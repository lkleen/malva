import { describe, it, expect, beforeEach } from 'vitest';
import type { BankConnection, SyncRun } from '@malva/shared/contracts/bank-connections';
import { createTestDb } from '../db/test-db';
import type { Db } from '../db/database';
import { runWithUserContext } from '../db/database';
import { PostgresBankConnectionRepository } from './bank-connection';
import { PostgresSyncRunRepository } from './sync-run';

describe('PostgresSyncRunRepository', () => {
  let db: Db;
  let connections: PostgresBankConnectionRepository;
  let repo: PostgresSyncRunRepository;
  let connectionId: number;

  function run<T>(fn: () => Promise<T>): Promise<T> {
    return runWithUserContext({ user: 'test', database: db }, fn);
  }

  beforeEach(async () => {
    db = await createTestDb();
    connections = new PostgresBankConnectionRepository();
    repo = new PostgresSyncRunRepository();
    connectionId = await run(() =>
      connections.create({
        bank_code: '12030000',
        bank_name: 'Testbank',
        server_url: 'https://fints.example.com/',
        login_name: 'alice',
        customer_id: null,
        tan_method: '902',
        tan_medium: null,
        banking_information: {},
        pin: null,
      }),
    );
  });

  it('start opens a run that finish closes and copies to the connection', async () => {
    const runId: number = await run(() => repo.start(connectionId, 'manual'));
    const open: SyncRun[] = await run(() => repo.listRecent(connectionId, 10));
    expect(open[0]).toMatchObject({ id: runId, trigger: 'manual', ended_at: null, status: null });

    await run(() => repo.finish(runId, { status: 'ok', newCount: 3, errorCode: null }));

    const [finished] = await run(() => repo.listRecent(connectionId, 10));
    expect(finished).toMatchObject({ status: 'ok', new_count: 3, error_code: null });
    expect(typeof finished!.ended_at).toBe('string');
    const connection: BankConnection | null = await run(() => connections.get(connectionId));
    expect(connection!.last_sync_status).toBe('ok');
    expect(connection!.last_sync_at).toBe(finished!.ended_at);
  });

  it('records a failure with its error code', async () => {
    const runId: number = await run(() => repo.start(connectionId, 'scheduled'));

    await run(() => repo.finish(runId, { status: 'failed', newCount: 0, errorCode: 'timeout' }));

    const connection: BankConnection | null = await run(() => connections.get(connectionId));
    expect(connection!.last_sync_status).toBe('failed');
    const [row] = await run(() => repo.listRecent(connectionId, 1));
    expect(row!.error_code).toBe('timeout');
  });

  it('throws when finishing an unknown or already finished run', async () => {
    const runId: number = await run(() => repo.start(connectionId, 'setup'));
    await run(() => repo.finish(runId, { status: 'ok', newCount: 0, errorCode: null }));

    await expect(
      run(() => repo.finish(runId, { status: 'ok', newCount: 0, errorCode: null })),
    ).rejects.toThrow();
    await expect(
      run(() => repo.finish(999, { status: 'ok', newCount: 0, errorCode: null })),
    ).rejects.toThrow();
  });

  it('listRecent returns the newest first, limited', async () => {
    const first: number = await run(() => repo.start(connectionId, 'manual'));
    const second: number = await run(() => repo.start(connectionId, 'manual'));

    const list: SyncRun[] = await run(() => repo.listRecent(connectionId, 1));

    expect(list.map((r) => r.id)).toEqual([second]);
    expect(first).toBeLessThan(second);
  });

  it('prune keeps only the newest runs of that connection', async () => {
    const other: number = await run(() =>
      connections.create({
        bank_code: '12030000',
        bank_name: 'Other',
        server_url: 'https://fints.example.com/',
        login_name: 'bob',
        customer_id: null,
        tan_method: '902',
        tan_medium: null,
        banking_information: {},
        pin: null,
      }),
    );
    const ids: number[] = [];
    for (let i: number = 0; i < 4; i++)
      ids.push(await run(() => repo.start(connectionId, 'manual')));
    await run(() => repo.start(other, 'manual'));

    await run(() => repo.prune(connectionId, 2));

    const kept: SyncRun[] = await run(() => repo.listRecent(connectionId, 10));
    expect(kept.map((r) => r.id)).toEqual([ids[3], ids[2]]);
    expect(await run(() => repo.listRecent(other, 10))).toHaveLength(1);
  });

  it('removing the connection removes its runs', async () => {
    await run(() => repo.start(connectionId, 'manual'));

    await run(() => connections.delete(connectionId));

    expect(await run(() => repo.listRecent(connectionId, 10))).toEqual([]);
  });

  it('lastSuccessAt is the end of the newest ok run', async () => {
    expect(await run(() => repo.lastSuccessAt(connectionId))).toBeNull();
    const ok: number = await run(() => repo.start(connectionId, 'manual'));
    await run(() => repo.finish(ok, { status: 'ok', newCount: 1, errorCode: null }));
    const failed: number = await run(() => repo.start(connectionId, 'scheduled'));
    await run(() =>
      repo.finish(failed, { status: 'failed', newCount: 0, errorCode: 'bank-refused' }),
    );

    const runs: SyncRun[] = await run(() => repo.listRecent(connectionId, 10));
    const okRun: SyncRun | undefined = runs.find((candidate) => candidate.id === ok);
    expect(await run(() => repo.lastSuccessAt(connectionId))).toBe(okRun!.ended_at);
  });

  it('listStartedSince filters by trigger and start time', async () => {
    await run(() => repo.start(connectionId, 'scheduled'));
    await run(() => repo.start(connectionId, 'manual'));
    await db.execute(
      `INSERT INTO sync_runs (bank_connection_id, trigger, started_at)
       VALUES ($1, 'scheduled', now() - interval '2 days')`,
      [connectionId],
    );
    const since: string = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const started: string[] = await run(() =>
      repo.listStartedSince({ connectionId, trigger: 'scheduled', since }),
    );

    expect(started).toHaveLength(1);
  });
});
