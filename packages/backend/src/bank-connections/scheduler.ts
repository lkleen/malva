import type { BankConnection, SyncInterval } from '@malva/shared/contracts/bank-connections';
import type { DataSource } from '../config/config';
import { runWithUserContext } from '../db/database';
import type { UserDatabaseLookup, UserDatabases } from '../db/user-databases';
import { getLogger } from '../logging/logger';
import { newTraceId, runWithTrace } from '../logging/trace-context';
import type { BankConnectionRepository } from '../repositories/bank-connection';
import type { SyncRunRepository } from '../repositories/sync-run';
import { BankConnectionServiceError } from './bank-connection-error';
import type { SyncService } from './sync-service';

/** How often the scheduler looks for due connections. */
export const SCHEDULER_TICK_MS: number = 60 * 1000;
/** Unattended runs per connection within `RUN_CAP_WINDOW_MS`. */
export const MAX_SCHEDULED_RUNS = 4;
const HOUR_MS: number = 60 * 60 * 1000;
/** The window of `MAX_SCHEDULED_RUNS`: the last 24 hours. */
export const RUN_CAP_WINDOW_MS: number = 24 * HOUR_MS;
/** A scheduled run that did not succeed is retried no sooner than this. */
export const RETRY_DELAY_MS: number = HOUR_MS;

const INTERVAL_MS: Readonly<Record<Exclude<SyncInterval, 'off'>, number>> = {
  '6h': 6 * HOUR_MS,
  daily: 24 * HOUR_MS,
  weekly: 7 * 24 * HOUR_MS,
};

export interface SyncSchedulerDeps {
  readonly users: Pick<UserDatabases, 'listUsersWithDatabase' | 'acquire'>;
  readonly bankConnections: Pick<BankConnectionRepository, 'list'>;
  readonly syncRuns: Pick<SyncRunRepository, 'lastSuccessAt' | 'listStartedSince'>;
  readonly sync: Pick<SyncService, 'runScheduled'>;
  readonly now: () => Date;
}

/**
 * Whether `connection` is due at `now` (decision 3): automatic sync on, not paused, a PIN stored,
 * `sync_interval` passed since the last successful sync (any trigger), fewer than
 * `MAX_SCHEDULED_RUNS` scheduled runs in the last 24 hours and none in the last
 * `RETRY_DELAY_MS`, so a failing bank is not asked every minute.
 */
export async function isDue(
  deps: Pick<SyncSchedulerDeps, 'syncRuns' | 'now'>,
  connection: BankConnection,
): Promise<boolean> {
  if (connection.sync_interval === 'off') return false;
  if (connection.paused_reason !== null || !connection.has_pin) return false;
  const now: number = deps.now().getTime();
  const lastSuccess: string | null = await deps.syncRuns.lastSuccessAt(connection.id);
  if (
    lastSuccess !== null &&
    now - new Date(lastSuccess).getTime() < INTERVAL_MS[connection.sync_interval]
  ) {
    return false;
  }
  const started: string[] = await deps.syncRuns.listStartedSince({
    connectionId: connection.id,
    trigger: 'scheduled',
    since: new Date(now - RUN_CAP_WINDOW_MS).toISOString(),
  });
  if (started.length >= MAX_SCHEDULED_RUNS) return false;
  const latest: string | undefined = started[0];
  return latest === undefined || now - new Date(latest).getTime() >= RETRY_DELAY_MS;
}

/**
 * Runs the due connections of every user with a database, one user and one connection after the
 * other, each user in their own context (their database). A tick never starts while the previous
 * one runs, so two scheduled runs never overlap. Scheduled runs never wait for a TAN (a TAN pauses
 * the connection), so a tick is bounded by the bank dialogs. This is the top level of a scheduled
 * run: failures are logged (the run row records the outcome) and never stop the timer.
 */
export class SyncScheduler {
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private readonly deps: SyncSchedulerDeps,
    private readonly tickMs: number = SCHEDULER_TICK_MS,
  ) {}

  start(): void {
    if (this.timer !== null) throw new Error('The sync scheduler is already running');
    this.stopped = false;
    this.timer = setInterval((): void => {
      void this.tick();
    }, this.tickMs);
    // Never keep the process alive just for the scheduler.
    this.timer.unref();
  }

  /** Stops the timer; a running tick finishes its current connection and starts no other. */
  stop(): void {
    this.stopped = true;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  /** One tick; while the previous one still runs it returns that one's promise. */
  tick(): Promise<void> {
    if (this.inFlight !== null) return this.inFlight;
    // Not a request, so a tick gets a trace id of its own.
    const tick: Promise<void> = runWithTrace(newTraceId(), () => this.runDue()).finally((): void => {
      this.inFlight = null;
    });
    this.inFlight = tick;
    return tick;
  }

  private async runDue(): Promise<void> {
    let users: string[];
    try {
      users = await this.deps.users.listUsersWithDatabase();
    } catch (error: unknown) {
      getLogger().error({ err: error }, 'Listing the users with a database failed');
      return;
    }
    for (const user of users) {
      if (this.stopped) return;
      try {
        const lookup: UserDatabaseLookup = await this.deps.users.acquire(user);
        if (lookup.status !== 'configured') continue;
        await runWithUserContext({ user, database: lookup.database.db }, () =>
          this.runDueOfUser(user),
        );
      } catch (error: unknown) {
        getLogger().error({ err: error }, 'The scheduled syncs of a user failed');
      }
    }
  }

  /** Runs in `user`'s context. */
  private async runDueOfUser(user: string): Promise<void> {
    const connections: BankConnection[] = await this.deps.bankConnections.list();
    for (const connection of connections) {
      if (this.stopped) return;
      try {
        if (!(await isDue(this.deps, connection))) continue;
        await this.deps.sync.runScheduled({ user, connectionId: connection.id });
      } catch (error: unknown) {
        if (error instanceof BankConnectionServiceError) {
          getLogger().info(
            { connectionId: connection.id, code: error.code },
            'Scheduled sync skipped',
          );
        } else {
          getLogger().error(
            { connectionId: connection.id, err: error },
            'A scheduled sync failed',
          );
        }
      }
    }
  }
}

export interface SchedulerWiring {
  readonly dataSource: DataSource;
  /** Whether this build has a FinTS product ID (`resolveFintsProductId` returned one). */
  readonly fintsAvailable: boolean;
  readonly deps: SyncSchedulerDeps;
}

/**
 * Starts the scheduler where automatic sync can run: never with the demo data, never without a
 * FinTS product ID. Returns the running scheduler (stop it on shutdown), or `null`.
 */
export function startSyncScheduler(wiring: SchedulerWiring): SyncScheduler | null {
  if (wiring.dataSource === 'demo' || !wiring.fintsAvailable) return null;
  const scheduler: SyncScheduler = new SyncScheduler(wiring.deps);
  scheduler.start();
  return scheduler;
}
