import { describe, expect, it, vi } from 'vitest';
import type {
  BankConnection,
  ConnectionSyncState,
  SyncMessage,
  SyncRun,
} from '@malva/shared/contracts/bank-connections';
import type { StatementFile } from '@malva/shared/contracts/statements';
import {
  BusyError,
  beginReconfiguring,
  endReconfiguring,
  isBusy,
  whileReconfiguring,
} from '../db/activity';
import type { PendingChallenge } from '../fints/fints-session';
import { createLogger, installLogger } from '../logging/logger';
import { runWithTrace } from '../logging/trace-context';
import type { ParsedStatement } from '../statements/statement';
import { StatementService } from '../statements/statement-service';
import { seedTransaction } from '../repositories/testing/seed';
import { BankConnectionServiceError } from './bank-connection-error';
import { SyncService, runKey } from './sync-service';
import {
  CHECKING,
  OTHER_USER,
  PIN,
  TODAY,
  USER,
  bankScript,
  createHarness,
  entry,
  gate,
  seedConnection,
} from './testing/fixtures';
import type { Harness } from './testing/fixtures';

const PHOTO_CHALLENGE: PendingChallenge = {
  kind: 'phototan',
  message: 'Scan the image',
  image: { mimeType: 'image/png', bytes: new Uint8Array([1]) },
  pollDelayMs: null,
};

async function expectCode(action: () => Promise<unknown>, code: string): Promise<void> {
  await expect(action()).rejects.toSatisfy(
    (error: unknown): boolean => error instanceof BankConnectionServiceError && error.code === code,
  );
}

async function waitUntilIdle(harness: Harness, connectionId: number): Promise<SyncRun> {
  await vi.waitFor(async () => {
    const state: ConnectionSyncState = await harness.run(() =>
      harness.sync.state({ connectionId }),
    );
    expect(state.running).toBe(false);
  });
  const [last] = await harness.run(() => harness.syncRuns.listRecent(connectionId, 1));
  if (last === undefined) throw new Error('No run recorded');
  return last;
}

async function countTransactions(harness: Harness, accountId: number): Promise<number> {
  const rows = await harness.db.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM transactions WHERE account_id = $1',
    [accountId],
  );
  return rows[0]?.count ?? 0;
}

describe('SyncService', () => {
  it('stores statements and balances of the linked syncable accounts, then dedupes', async () => {
    const harness: Harness = await createHarness(bankScript());
    const { connectionId, checkingId, visaId } = await seedConnection(harness);
    await harness.run(() => harness.bankConnections.setPaused(connectionId, 'tan-required'));

    const { run_id } = await harness.run(() =>
      harness.sync.syncNow({ connectionId, trigger: 'manual' }),
    );
    const first: SyncRun = await waitUntilIdle(harness, connectionId);

    expect(first).toMatchObject({ id: run_id, status: 'ok', new_count: 2, error_code: null });
    expect(await countTransactions(harness, checkingId)).toBe(1);
    expect(await countTransactions(harness, visaId)).toBe(1);
    const balances = await harness.db.query<{ balance: number | null; balance_date: string }>(
      'SELECT balance, balance_date FROM accounts WHERE id = $1',
      [checkingId],
    );
    // HKSAL's balance wins over the statement's closing balance.
    expect(balances[0]).toEqual({ balance: 987.5, balance_date: TODAY });
    const connection: BankConnection | null = await harness.run(() =>
      harness.bankConnections.get(connectionId),
    );
    expect(connection).toMatchObject({ paused_reason: null, last_sync_status: 'ok' });
    // The PIN came from the stored, encrypted one.
    expect(harness.bank.calls.logins[0]?.pin).toBe(PIN);
    expect(harness.requests.map((request) => request.from)).toEqual([null, null]);

    await harness.run(() => harness.sync.syncNow({ connectionId, trigger: 'manual' }));
    const second: SyncRun = await waitUntilIdle(harness, connectionId);

    expect(second).toMatchObject({ status: 'ok', new_count: 0 });
    // From the newest booked transaction minus ten days, to today.
    expect(harness.requests.slice(2)).toEqual([
      expect.objectContaining({ from: '2026-12-08', to: TODAY }),
      expect.objectContaining({ from: '2026-12-09', to: TODAY }),
    ]);
  });

  it('answers busy for a second sync of the same connection', async () => {
    const held = gate();
    const harness: Harness = await createHarness(
      bankScript({ gates: { getStatements: held.promise } }),
    );
    const { connectionId } = await seedConnection(harness);

    const first = harness.run(() => harness.sync.syncNow({ connectionId, trigger: 'manual' }));
    const second = harness.run(() => harness.sync.syncNow({ connectionId, trigger: 'manual' }));

    await expect(first).resolves.toEqual({ run_id: expect.any(Number) });
    await expectCode(() => second, 'busy');
    held.open();
    expect((await waitUntilIdle(harness, connectionId)).status).toBe('ok');
  });

  it('starts one run when two users sync the same connection at once; both see it', async () => {
    const held = gate();
    const harness: Harness = await createHarness(
      bankScript({ gates: { getStatements: held.promise } }),
    );
    const { connectionId } = await seedConnection(harness);
    const start = (user: string): Promise<{ run_id: number }> =>
      harness.runAs(user, () => harness.sync.syncNow({ connectionId, trigger: 'manual' }));

    const results = await Promise.allSettled([start(USER), start(OTHER_USER)]);

    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
    expect(results[1]).toMatchObject({ reason: { code: 'busy' } });
    const states: ConnectionSyncState[] = await Promise.all(
      [USER, OTHER_USER].map((user) =>
        harness.runAs(user, () => harness.sync.state({ connectionId })),
      ),
    );
    expect(states[0]).toMatchObject({ running: true, run_id: expect.any(Number) });
    expect(states[1]).toEqual(states[0]);
    held.open();
    await waitUntilIdle(harness, connectionId);
    const runs: SyncRun[] = await harness.run(() => harness.syncRuns.listRecent(connectionId, 5));
    expect(runs).toHaveLength(1);
  });

  it('lets another user answer the TAN of a run', async () => {
    const harness: Harness = await createHarness(
      bankScript({ tans: { getStatements: { challenge: PHOTO_CHALLENGE } } }),
    );
    const { connectionId, visaId } = await seedConnection(harness);
    // One account, so the bank asks once.
    await harness.db.execute(
      'UPDATE accounts SET bank_connection_id = NULL, bank_account_number = NULL WHERE id = $1',
      [visaId],
    );
    await harness.run(() => harness.sync.syncNow({ connectionId, trigger: 'manual' }));
    await vi.waitFor(async () => {
      const state: ConnectionSyncState = await harness.runAs(OTHER_USER, () =>
        harness.sync.state({ connectionId }),
      );
      expect(state.challenge).toMatchObject({ kind: 'phototan' });
    });

    await harness.runAs(OTHER_USER, () =>
      harness.sync.answerTan({ connectionId }, { tan: '424242' }),
    );
    await expectCode(
      () => harness.run(() => harness.sync.answerTan({ connectionId }, { tan: '111111' })),
      'no-challenge',
    );

    expect((await waitUntilIdle(harness, connectionId)).status).toBe('ok');
    expect(harness.bank.calls.tans).toEqual(['424242']);
  });

  it('refuses reconfiguring while a sync runs, and a sync while reconfiguring', async () => {
    const held = gate();
    const harness: Harness = await createHarness(
      bankScript({ gates: { getStatements: held.promise } }),
    );
    const { connectionId } = await seedConnection(harness);
    await harness.run(() => harness.sync.syncNow({ connectionId, trigger: 'manual' }));

    const save = vi.fn(async (): Promise<void> => undefined);
    await expect(harness.runAs(OTHER_USER, () => whileReconfiguring(save))).rejects.toThrow(
      BusyError,
    );
    expect(save).not.toHaveBeenCalled();
    held.open();
    await waitUntilIdle(harness, connectionId);
    expect(isBusy()).toBe(false);

    beginReconfiguring();
    try {
      await expectCode(
        () =>
          harness.runAs(OTHER_USER, () =>
            harness.sync.syncNow({ connectionId, trigger: 'manual' }),
          ),
        'busy',
      );
    } finally {
      endReconfiguring();
    }
  });

  it('does not pause for a rejected PIN that was replaced during the run', async () => {
    const held = gate();
    const harness: Harness = await createHarness(
      bankScript({
        gates: { getStatements: held.promise },
        failures: { getStatements: 'pin-rejected' },
      }),
    );
    const { connectionId } = await seedConnection(harness);
    await harness.run(() => harness.sync.syncNow({ connectionId, trigger: 'manual' }));
    await vi.waitFor(() => expect(harness.requests).toHaveLength(1));

    await harness.runAs(OTHER_USER, () =>
      harness.connections.setPin({ connectionId }, { pin: '99999' }),
    );
    held.open();

    expect(await waitUntilIdle(harness, connectionId)).toMatchObject({
      status: 'failed',
      error_code: 'pin-rejected',
    });
    expect(
      (await harness.run(() => harness.bankConnections.get(connectionId)))?.paused_reason,
    ).toBeNull();
  });

  it('completes a scheduled run without a signed-in user', async () => {
    const harness: Harness = await createHarness(bankScript());
    const { connectionId } = await seedConnection(harness);

    await harness.runAs(null, () => harness.sync.runScheduled({ connectionId }));

    const [run] = await harness.run(() => harness.syncRuns.listRecent(connectionId, 1));
    expect(run).toMatchObject({ trigger: 'scheduled', status: 'ok', new_count: 2 });
  });

  it('asks for the TAN of a manual run and goes on with the answer', async () => {
    const harness: Harness = await createHarness(
      bankScript({ tans: { getStatements: { challenge: PHOTO_CHALLENGE } } }),
    );
    const { connectionId } = await seedConnection(harness);
    await expectCode(
      () => harness.run(() => harness.sync.answerTan({ connectionId }, { tan: '1' })),
      'no-challenge',
    );

    const { run_id } = await harness.run(() =>
      harness.sync.syncNow({ connectionId, trigger: 'manual' }),
    );
    await vi.waitFor(async () => {
      const state: ConnectionSyncState = await harness.run(() =>
        harness.sync.state({ connectionId }),
      );
      expect(state).toMatchObject({ running: true, run_id, challenge: { kind: 'phototan' } });
    });
    await harness.run(() => harness.sync.answerTan({ connectionId }, { tan: '424242' }));
    await vi.waitFor(async () => {
      const state: ConnectionSyncState = await harness.run(() =>
        harness.sync.state({ connectionId }),
      );
      expect(state.challenge).toMatchObject({ kind: 'phototan' });
    });
    // The second account asks again (the fake asks on every statement request).
    await harness.run(() => harness.sync.answerTan({ connectionId }, { tan: '434343' }));

    expect((await waitUntilIdle(harness, connectionId)).status).toBe('ok');
    expect(harness.bank.calls.tans).toEqual(['424242', '434343']);
  });

  it('pauses the connection when a scheduled run needs a TAN', async () => {
    const harness: Harness = await createHarness(
      bankScript({ tans: { getStatements: { challenge: PHOTO_CHALLENGE } } }),
    );
    const { connectionId } = await seedConnection(harness);

    await harness.runAs(null, () => harness.sync.runScheduled({ connectionId }));

    const [run] = await harness.run(() => harness.syncRuns.listRecent(connectionId, 1));
    expect(run).toMatchObject({
      trigger: 'scheduled',
      status: 'tan-required',
      error_code: 'tan-required',
    });
    const connection: BankConnection | null = await harness.run(() =>
      harness.bankConnections.get(connectionId),
    );
    expect(connection?.paused_reason).toBe('tan-required');
    expect(harness.registry.challenge(runKey({ connectionId }))).toBeNull();
  });

  it('pauses with pin-rejected; a successful manual run with a new PIN lifts it', async () => {
    const harness: Harness = await createHarness(
      bankScript({ failures: { getStatements: 'pin-rejected' } }),
    );
    const { connectionId } = await seedConnection(harness);

    await harness.runAs(null, () => harness.sync.runScheduled({ connectionId }));

    const [failed] = await harness.run(() => harness.syncRuns.listRecent(connectionId, 1));
    expect(failed).toMatchObject({ status: 'failed', error_code: 'pin-rejected' });
    expect(
      (await harness.run(() => harness.bankConnections.get(connectionId)))?.paused_reason,
    ).toBe('pin-rejected');

    const healthy: Harness = await createHarness(bankScript());
    const seeded = await seedConnection(healthy);
    await healthy.run(() => healthy.bankConnections.setPaused(seeded.connectionId, 'pin-rejected'));
    await healthy.run(() =>
      healthy.sync.syncNow({
        connectionId: seeded.connectionId,
        pin: 'typed-pin',
        trigger: 'manual',
      }),
    );
    expect((await waitUntilIdle(healthy, seeded.connectionId)).status).toBe('ok');
    expect(healthy.bank.calls.logins[0]?.pin).toBe('typed-pin');
    expect(
      (await healthy.run(() => healthy.bankConnections.get(seeded.connectionId)))?.paused_reason,
    ).toBeNull();
  });

  it('pauses when the bank rejects the login, so it is not repeated until it is locked', async () => {
    const harness: Harness = await createHarness(
      bankScript({ failures: { getStatements: 'login-rejected' } }),
    );
    const { connectionId } = await seedConnection(harness);

    await harness.runAs(null, () => harness.sync.runScheduled({ connectionId }));

    expect(
      (await harness.run(() => harness.bankConnections.get(connectionId)))?.paused_reason,
    ).toBe('pin-rejected');
  });

  it('needs a PIN when none is stored, refuses unknown connections and demo mode', async () => {
    const harness: Harness = await createHarness(bankScript());
    const { connectionId } = await seedConnection(harness, { pin: false });

    await expectCode(
      () => harness.run(() => harness.sync.syncNow({ connectionId, trigger: 'manual' })),
      'pin-required',
    );
    await expectCode(
      () => harness.run(() => harness.sync.syncNow({ connectionId: 999, trigger: 'manual' })),
      'not-found',
    );
    // A failed start frees the slot again.
    await harness.run(() => harness.sync.syncNow({ connectionId, pin: PIN, trigger: 'manual' }));
    expect((await waitUntilIdle(harness, connectionId)).status).toBe('ok');

    const demo: SyncService = new SyncService({
      dataSource: 'demo',
      sessions: harness.bank.factory,
      registry: harness.registry,
      crypto: harness.crypto,
      bankConnections: harness.bankConnections,
      syncRuns: harness.syncRuns,
      now: (): Date => new Date(),
    });
    await expectCode(
      () => harness.run(() => demo.syncNow({ connectionId, trigger: 'manual' })),
      'demo-mode',
    );
  });

  it('stores a booking a CAMT upload brought in during the sync only once', async () => {
    const held = gate();
    const harness: Harness = await createHarness(
      bankScript({ gates: { getStatements: held.promise } }),
    );
    const { connectionId, checkingId } = await seedConnection(harness);
    const upload: ParsedStatement = {
      account: { iban: CHECKING.iban ?? '', bic: null, holderName: null, currency: 'EUR' },
      kind: 'statement',
      from: '2026-12-18',
      to: '2026-12-18',
      openingBalance: null,
      closingBalance: null,
      entries: [entry({ date: '2026-12-18', amount: -12.5, reference: 'REF-1' })],
    };
    const statements: StatementService = new StatementService({
      dataSource: 'local',
      parse: (): ParsedStatement[] => [upload],
    });
    const file: StatementFile = { name: 'upload.xml', xml: '' };

    await harness.run(() => harness.sync.syncNow({ connectionId, trigger: 'manual' }));
    await vi.waitFor(() => expect(harness.requests).toHaveLength(1));
    // The sync waits at the bank; the upload goes through the same merge meanwhile.
    await harness.run(() => statements.importFiles([file]));
    held.open();
    const run: SyncRun = await waitUntilIdle(harness, connectionId);

    expect(run).toMatchObject({ status: 'ok', new_count: 1 });
    expect(await countTransactions(harness, checkingId)).toBe(1);
  });

  it('merges only into accounts still linked when the merge starts', async () => {
    const held = gate();
    const harness: Harness = await createHarness(
      bankScript({ gates: { getStatements: held.promise } }),
    );
    const { connectionId, checkingId, visaId } = await seedConnection(harness);
    await seedTransaction(harness.db, {
      ...entry({ date: '2026-12-01', amount: 1, reference: null }),
      account_id: visaId,
      comment: null,
      category_id: null,
    });

    await harness.run(() => harness.sync.syncNow({ connectionId, trigger: 'manual' }));
    await vi.waitFor(() => expect(harness.requests).toHaveLength(1));
    await harness.db.execute(
      'UPDATE accounts SET bank_connection_id = NULL, bank_account_number = NULL WHERE id = $1',
      [checkingId],
    );
    held.open();
    const run: SyncRun = await waitUntilIdle(harness, connectionId);

    expect(run).toMatchObject({ status: 'ok', new_count: 1 });
    expect(await countTransactions(harness, checkingId)).toBe(0);
  });
});

describe('SyncService messages', () => {
  const BANK_TEXT: string = 'Guten Tag Alice Example';

  async function finishedState(
    harness: Harness,
    connectionId: number,
  ): Promise<ConnectionSyncState> {
    return vi.waitFor(async (): Promise<ConnectionSyncState> => {
      const state: ConnectionSyncState = await harness.run(() =>
        harness.sync.state({ connectionId }),
      );
      expect(state.running).toBe(false);
      return state;
    });
  }

  async function runOnce(harness: Harness, connectionId: number): Promise<ConnectionSyncState> {
    await harness.run(() => harness.sync.syncNow({ connectionId, trigger: 'manual' }));
    return finishedState(harness, connectionId);
  }

  function kinds(state: ConnectionSyncState): string[] {
    return state.messages.map((message: SyncMessage): string => message.kind);
  }

  it('lists the steps and bank texts of a run, replaced by the next one', async () => {
    const harness: Harness = await createHarness(
      bankScript({ answers: { getStatements: [{ code: 20, text: BANK_TEXT }] } }),
    );
    const { connectionId } = await seedConnection(harness);

    const first: ConnectionSyncState = await runOnce(harness, connectionId);

    expect(kinds(first)).toEqual([
      'connecting',
      'fetching',
      'bank',
      'fetched',
      'fetching',
      'bank',
      'fetched',
      'storing',
      'done',
    ]);
    // The user's own name for the account, not the bank's product name.
    expect(first.messages[1]).toMatchObject({ account: 'Giro' });
    expect(first.messages[3]).toMatchObject({
      account: 'Giro',
      count: 1,
      from: null,
      overlap_days: 0,
    });
    expect(first.messages.at(-1)).toMatchObject({ new_count: 2 });

    const second: ConnectionSyncState = await runOnce(harness, connectionId);

    expect(second.run_id).not.toBe(first.run_id);
    expect(second.messages).toHaveLength(first.messages.length);
    expect(second.messages[0]?.seq).toBe(1);
    // Ten days before the newest transaction again, so the stored entry is sent once more.
    expect(second.messages[3]).toMatchObject({
      account: 'Giro',
      count: 1,
      from: '2026-12-08',
      overlap_days: 10,
    });
    expect(second.messages.at(-1)).toMatchObject({ kind: 'done', new_count: 0 });
  });

  it.each(['pin-rejected', 'bank-refused'] as const)(
    'ends with failed for %s, with the bank text before it',
    async (code: 'pin-rejected' | 'bank-refused') => {
      const harness: Harness = await createHarness(
        bankScript({
          failures: { getStatements: code },
          answers: { getStatements: [{ code: 9942, text: BANK_TEXT }] },
        }),
      );
      const { connectionId } = await seedConnection(harness);

      const state: ConnectionSyncState = await runOnce(harness, connectionId);

      expect(kinds(state)).toEqual(['connecting', 'fetching', 'bank', 'failed']);
      expect(state.messages.at(-1)).toMatchObject({ error: code, trace_id: null });
    },
  );

  it('records the TAN steps of a typed TAN and never the TAN', async () => {
    const harness: Harness = await createHarness(
      bankScript({ tans: { getStatements: { challenge: PHOTO_CHALLENGE } } }),
    );
    const { connectionId, visaId } = await seedConnection(harness);
    await harness.db.execute(
      'UPDATE accounts SET bank_connection_id = NULL, bank_account_number = NULL WHERE id = $1',
      [visaId],
    );
    await harness.run(() => harness.sync.syncNow({ connectionId, trigger: 'manual' }));
    await vi.waitFor(async () => {
      const state: ConnectionSyncState = await harness.run(() =>
        harness.sync.state({ connectionId }),
      );
      expect(state.challenge).not.toBeNull();
      expect(kinds(state)).toEqual(['connecting', 'fetching', 'tan-requested']);
    });
    await harness.run(() => harness.sync.answerTan({ connectionId }, { tan: '424242' }));

    const state: ConnectionSyncState = await finishedState(harness, connectionId);

    expect(kinds(state)).toEqual([
      'connecting',
      'fetching',
      'tan-requested',
      'tan-accepted',
      'fetched',
      'storing',
      'done',
    ]);
    expect(JSON.stringify(state)).not.toContain('424242');
  });

  it('does not repeat the request or the bank texts while polling a decoupled TAN', async () => {
    const harness: Harness = await createHarness(
      bankScript({
        tans: {
          getStatements: {
            challenge: { kind: 'decoupled', message: null, image: null, pollDelayMs: 1 },
            polls: 4,
          },
        },
        answers: {
          getStatements: [
            { code: 3955, text: 'Bitte freigeben' },
            { code: 3076, text: BANK_TEXT },
          ],
        },
      }),
    );
    const { connectionId, visaId } = await seedConnection(harness);
    await harness.db.execute(
      'UPDATE accounts SET bank_connection_id = NULL, bank_account_number = NULL WHERE id = $1',
      [visaId],
    );

    const state: ConnectionSyncState = await runOnce(harness, connectionId);

    expect(kinds(state)).toEqual([
      'connecting',
      'fetching',
      'bank',
      'bank',
      'tan-requested',
      'tan-accepted',
      'fetched',
      'storing',
      'done',
    ]);
  });

  it('records a scheduled run that needs a TAN as failed with tan-required', async () => {
    const harness: Harness = await createHarness(
      bankScript({ tans: { getStatements: { challenge: PHOTO_CHALLENGE } } }),
    );
    const { connectionId } = await seedConnection(harness);

    await harness.runAs(null, () =>
      runWithTrace('a'.repeat(32), () => harness.sync.runScheduled({ connectionId })),
    );
    const state: ConnectionSyncState = await finishedState(harness, connectionId);

    expect(kinds(state)).toEqual(['connecting', 'fetching', 'tan-requested', 'failed']);
    expect(state.messages.at(-1)).toMatchObject({
      error: 'tan-required',
      trace_id: 'a'.repeat(32),
    });
  });

  it('keeps bank texts out of the log and the database', async () => {
    let output: string = '';
    installLogger(
      createLogger('trace', {
        write: (line: string): void => {
          output += line;
        },
      }),
    );
    const harness: Harness = await createHarness(
      bankScript({
        failures: { getStatements: 'bank-refused' },
        answers: { getStatements: [{ code: 9050, text: BANK_TEXT }] },
      }),
    );
    const { connectionId } = await seedConnection(harness);

    const state: ConnectionSyncState = await runOnce(harness, connectionId);

    expect(JSON.stringify(state.messages)).toContain(BANK_TEXT);
    expect(output).toContain('A sync run did not succeed');
    expect(output).not.toContain(BANK_TEXT);
    const rows = await harness.db.query('SELECT * FROM sync_runs');
    expect(JSON.stringify(rows)).not.toContain(BANK_TEXT);
  });
});
