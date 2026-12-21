import type {
  SyncRun,
  SyncRunStatus,
  SyncRunTrigger,
} from '@malva/shared/contracts/bank-connections';
import { getDb } from '../db/database';

export interface SyncRunResult {
  readonly status: SyncRunStatus;
  readonly newCount: number;
  readonly errorCode: string | null;
}

export interface StartedSinceQuery {
  readonly connectionId: number;
  readonly trigger: SyncRunTrigger;
  /** ISO timestamp. */
  readonly since: string;
}

/** Access to the `sync_runs` table. */
export interface SyncRunRepository {
  /** Opens a run (started now, not ended) and returns its id. */
  start(connectionId: number, trigger: SyncRunTrigger): Promise<number>;
  /**
   * Closes the run and, in the same transaction, copies its end time and status to the
   * connection's `last_sync_at` / `last_sync_status`. Throws for an unknown or already finished run.
   */
  finish(runId: number, result: SyncRunResult): Promise<void>;
  /** The newest runs of the connection first. */
  listRecent(connectionId: number, limit: number): Promise<SyncRun[]>;
  /** Deletes all but the `keep` newest runs of the connection. */
  prune(connectionId: number, keep?: number): Promise<void>;
  /** ISO end time of the connection's newest `ok` run, `null` when there is none. */
  lastSuccessAt(connectionId: number): Promise<string | null>;
  /** ISO start times of the connection's runs with `trigger` started at or after `since`, newest first. */
  listStartedSince(query: StartedSinceQuery): Promise<string[]>;
}

const DEFAULT_KEEP: number = 50;

export class PostgresSyncRunRepository implements SyncRunRepository {
  async start(connectionId: number, trigger: SyncRunTrigger): Promise<number> {
    const rows: { id: number }[] = await getDb().query<{ id: number }>(
      `INSERT INTO sync_runs (bank_connection_id, trigger) VALUES ($1, $2) RETURNING id`,
      [connectionId, trigger],
    );
    const id: number | undefined = rows[0]?.id;
    if (id === undefined) throw new Error('Sync run insert did not return an id');
    return id;
  }

  async finish(runId: number, result: SyncRunResult): Promise<void> {
    await getDb().transaction(async (tx): Promise<void> => {
      const rows: { bank_connection_id: number }[] = await tx.query<{
        bank_connection_id: number;
      }>(
        `UPDATE sync_runs
         SET ended_at = now(), status = $1, new_count = $2, error_code = $3
         WHERE id = $4 AND ended_at IS NULL
         RETURNING bank_connection_id`,
        [result.status, result.newCount, result.errorCode, runId],
      );
      const connectionId: number | undefined = rows[0]?.bank_connection_id;
      if (connectionId === undefined) throw new Error(`Sync run ${runId} is unknown or finished`);
      await tx.execute(
        `UPDATE bank_connections SET last_sync_at = now(), last_sync_status = $1 WHERE id = $2`,
        [result.status, connectionId],
      );
    });
  }

  async listRecent(connectionId: number, limit: number): Promise<SyncRun[]> {
    return getDb().query<SyncRun>(
      `SELECT id, bank_connection_id, trigger, started_at, ended_at, status, new_count, error_code
       FROM sync_runs WHERE bank_connection_id = $1
       ORDER BY started_at DESC, id DESC LIMIT $2`,
      [connectionId, limit],
    );
  }

  async prune(connectionId: number, keep: number = DEFAULT_KEEP): Promise<void> {
    await getDb().execute(
      `DELETE FROM sync_runs
       WHERE bank_connection_id = $1
         AND id NOT IN (
           SELECT id FROM sync_runs WHERE bank_connection_id = $1
           ORDER BY started_at DESC, id DESC LIMIT $2
         )`,
      [connectionId, keep],
    );
  }

  async lastSuccessAt(connectionId: number): Promise<string | null> {
    const rows: { ended_at: string | null }[] = await getDb().query<{ ended_at: string | null }>(
      `SELECT max(ended_at) AS ended_at FROM sync_runs
       WHERE bank_connection_id = $1 AND status = 'ok'`,
      [connectionId],
    );
    return rows[0]?.ended_at ?? null;
  }

  async listStartedSince(query: StartedSinceQuery): Promise<string[]> {
    const rows: { started_at: string }[] = await getDb().query<{ started_at: string }>(
      `SELECT started_at FROM sync_runs
       WHERE bank_connection_id = $1 AND trigger = $2 AND started_at >= $3
       ORDER BY started_at DESC`,
      [query.connectionId, query.trigger, query.since],
    );
    return rows.map((row: { started_at: string }): string => row.started_at);
  }
}
