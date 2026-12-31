import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import { currentUser, getDb } from '../db/database';
import type { Db } from '../db/database';
import type { FinanceDatabaseLookup } from '../db/finance-database';
import type { StartedSinceQuery } from '../repositories/sync-run';
import { BankConnectionServiceError } from './bank-connection-error';
import { MAX_SCHEDULED_RUNS, SyncScheduler, isDue, startSyncScheduler } from './scheduler';
import type { SyncSchedulerDeps } from './scheduler';
import { gate } from './testing/fixtures';

const NOW: Date = new Date('2026-12-21T12:00:00Z');
const HOUR: number = 60 * 60 * 1000;

function ago(ms: number): string {
  return new Date(NOW.getTime() - ms).toISOString();
}

function connection(overrides: Partial<BankConnection>): BankConnection {
  return {
    id: 1,
    bank_code: '12030000',
    bank_name: 'Testbank',
    server_url: 'https://fints.example.com/',
    login_name: 'alice',
    customer_id: null,
    tan_method: '902',
    tan_medium: null,
    has_pin: true,
    sync_interval: 'daily',
    paused_reason: null,
    consent_valid_until: null,
    last_sync_at: null,
    last_sync_status: null,
    created_at: ago(100 * HOUR),
    ...overrides,
  };
}

interface RunHistory {
  readonly lastSuccess: string | null;
  readonly scheduledStarts: readonly string[];
}

function runsOf(history: RunHistory): SyncSchedulerDeps['syncRuns'] {
  return {
    lastSuccessAt: async (): Promise<string | null> => history.lastSuccess,
    listStartedSince: async (query: StartedSinceQuery): Promise<string[]> =>
      history.scheduledStarts.filter((start: string): boolean => start >= query.since),
  };
}

function due(target: BankConnection, history: RunHistory): Promise<boolean> {
  return isDue({ syncRuns: runsOf(history), now: (): Date => NOW }, target);
}

const NONE: RunHistory = { lastSuccess: null, scheduledStarts: [] };

describe('isDue', () => {
  it('is due once the interval passed since the last successful sync', async () => {
    expect(await due(connection({}), NONE)).toBe(true);
    expect(await due(connection({}), { ...NONE, lastSuccess: ago(23 * HOUR) })).toBe(false);
    expect(await due(connection({}), { ...NONE, lastSuccess: ago(24 * HOUR) })).toBe(true);
    expect(
      await due(connection({ sync_interval: '6h' }), { ...NONE, lastSuccess: ago(6 * HOUR) }),
    ).toBe(true);
    expect(
      await due(connection({ sync_interval: 'weekly' }), { ...NONE, lastSuccess: ago(48 * HOUR) }),
    ).toBe(false);
  });

  it('skips connections that are off, paused or without a PIN', async () => {
    expect(await due(connection({ sync_interval: 'off' }), NONE)).toBe(false);
    expect(await due(connection({ paused_reason: 'tan-required' }), NONE)).toBe(false);
    expect(await due(connection({ paused_reason: 'pin-rejected' }), NONE)).toBe(false);
    expect(await due(connection({ has_pin: false }), NONE)).toBe(false);
  });

  it('runs at most four unattended runs a day, at most one an hour', async () => {
    const hourly: string[] = [2, 4, 6, 8].map((hours: number): string => ago(hours * HOUR));
    expect(hourly).toHaveLength(MAX_SCHEDULED_RUNS);

    expect(await due(connection({}), { ...NONE, scheduledStarts: hourly })).toBe(false);
    expect(await due(connection({}), { ...NONE, scheduledStarts: hourly.slice(1) })).toBe(true);
    expect(await due(connection({}), { ...NONE, scheduledStarts: [ago(HOUR / 2)] })).toBe(false);
    // Starts older than 24 hours do not count.
    expect(
      await due(connection({}), { ...NONE, scheduledStarts: [ago(25 * HOUR), ago(26 * HOUR)] }),
    ).toBe(true);
  });
});

describe('SyncScheduler', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const financeDb: Db = {} as Db;
  const configured: FinanceDatabaseLookup = {
    status: 'configured',
    database: {
      db: financeDb,
      settings: { host: 'local', port: 0, name: 'local', user: 'x' },
    },
  };

  function deps(overrides: Partial<SyncSchedulerDeps>): SyncSchedulerDeps {
    return {
      database: { acquire: async (): Promise<FinanceDatabaseLookup> => configured },
      bankConnections: {
        list: async (): Promise<BankConnection[]> => [
          connection({ id: 1 }),
          connection({ id: 2, paused_reason: 'tan-required' }),
          connection({ id: 3 }),
        ],
      },
      syncRuns: runsOf(NONE),
      sync: { runScheduled: vi.fn(async (): Promise<void> => undefined) },
      now: (): Date => NOW,
      ...overrides,
    };
  }

  it('runs the due connections one after another on the finance database, as no user', async () => {
    const calls: number[] = [];
    const runScheduled = vi.fn(async (target: { connectionId: number }): Promise<void> => {
      calls.push(target.connectionId);
      expect(getDb()).toBe(financeDb);
      expect(() => currentUser()).toThrow('no signed-in user');
      if (target.connectionId === 1) throw new BankConnectionServiceError('busy', 'running');
    });
    const scheduler: SyncScheduler = new SyncScheduler(deps({ sync: { runScheduled } }));

    await scheduler.tick();

    expect(calls).toEqual([1, 3]);
  });

  it('starts no other connection once stopped', async () => {
    const held = gate();
    const runScheduled = vi.fn((): Promise<void> => held.promise);
    const scheduler: SyncScheduler = new SyncScheduler(deps({ sync: { runScheduled } }));

    const tick: Promise<void> = scheduler.tick();
    await vi.waitFor(() => expect(runScheduled).toHaveBeenCalledTimes(1));
    scheduler.stop();
    held.open();
    await tick;

    expect(runScheduled).toHaveBeenCalledTimes(1);
  });

  it('runs nothing without a database, and goes on after a failed lookup', async () => {
    const runScheduled = vi.fn(async (): Promise<void> => undefined);
    const acquire = vi
      .fn<SyncSchedulerDeps['database']['acquire']>()
      .mockResolvedValueOnce({ status: 'unconfigured' })
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED'))
      .mockResolvedValue(configured);
    const scheduler: SyncScheduler = new SyncScheduler(
      deps({ database: { acquire }, sync: { runScheduled } }),
    );

    await scheduler.tick();
    await scheduler.tick();
    expect(runScheduled).not.toHaveBeenCalled();
    await scheduler.tick();
    expect(runScheduled).toHaveBeenCalledTimes(2);
  });

  it('never overlaps ticks', async () => {
    const held = gate();
    const runScheduled = vi.fn((): Promise<void> => held.promise);
    const scheduler: SyncScheduler = new SyncScheduler(
      deps({
        bankConnections: { list: async (): Promise<BankConnection[]> => [connection({})] },
        sync: { runScheduled },
      }),
    );

    const first: Promise<void> = scheduler.tick();
    const second: Promise<void> = scheduler.tick();
    await vi.waitFor(() => expect(runScheduled).toHaveBeenCalledTimes(1));
    expect(second).toBe(first);
    held.open();
    await first;

    await scheduler.tick();
    expect(runScheduled).toHaveBeenCalledTimes(2);
  });

  it('ticks every minute once started, and stops', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const acquire = vi.fn(async (): Promise<FinanceDatabaseLookup> => ({ status: 'unconfigured' }));
    const scheduler: SyncScheduler = new SyncScheduler(deps({ database: { acquire } }));

    scheduler.start();
    expect(() => scheduler.start()).toThrow();
    vi.advanceTimersByTime(60_000);
    await vi.waitFor(() => expect(acquire).toHaveBeenCalledTimes(1));
    scheduler.stop();
    vi.advanceTimersByTime(120_000);
    expect(acquire).toHaveBeenCalledTimes(1);
  });

  it('is started only outside demo mode and with a FinTS product ID', () => {
    expect(startSyncScheduler({ dataSource: 'demo', fintsAvailable: true, deps: deps({}) })).toBe(
      null,
    );
    expect(
      startSyncScheduler({ dataSource: 'local', fintsAvailable: false, deps: deps({}) }),
    ).toBeNull();
    const scheduler: SyncScheduler | null = startSyncScheduler({
      dataSource: 'postgres',
      fintsAvailable: true,
      deps: deps({}),
    });
    expect(scheduler).toBeInstanceOf(SyncScheduler);
    scheduler?.stop();
  });
});
