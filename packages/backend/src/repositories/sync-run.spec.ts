import { describe, it, expect, beforeEach } from 'vitest';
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
    const open = await run(() => repo.listRecent(connectionId, 10));
    expect(open[0]).toMatchObject({ id: runId, trigger: 'manual', ended_at: null, status: null });

    await run(() => repo.finish(runId, { status: 'ok', newCount: 3, errorCode: null }));

    const [finished] = await run(() => repo.listRecent(connectionId, 10));
    expect(finished).toMatchObject({ status: 'ok', new_count: 3, error_code: null });
    expect(typeof finished!.ended_at).toBe('string');
    const connection = await run(() => connections.get(connectionId));
    expect(connection!.last_sync_status).toBe('ok');
    expect(connection!.last_sync_at).toBe(finished!.ended_at);
  });

  it('records a failure with its error code', async () => {
    const runId: number = await run(() => repo.start(connectionId, 'scheduled'));

    await run(() => repo.finish(runId, { status: 'failed', newCount: 0, errorCode: 'timeout' }));

    const connection = await run(() => connections.get(connectionId));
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

    const list = await run(() => repo.listRecent(connectionId, 1));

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
    for (let i = 0; i < 4; i++) ids.push(await run(() => repo.start(connectionId, 'manual')));
    await run(() => repo.start(other, 'manual'));

    await run(() => repo.prune(connectionId, 2));

    const kept = await run(() => repo.listRecent(connectionId, 10));
    expect(kept.map((r) => r.id)).toEqual([ids[3], ids[2]]);
    expect(await run(() => repo.listRecent(other, 10))).toHaveLength(1);
  });

  it('removing the connection removes its runs', async () => {
    await run(() => repo.start(connectionId, 'manual'));

    await run(() => connections.delete(connectionId));

    expect(await run(() => repo.listRecent(connectionId, 10))).toEqual([]);
  });
});
