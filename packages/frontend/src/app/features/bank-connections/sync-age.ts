import type { BankConnection, SyncInterval } from '@malva/shared/contracts/bank-connections';

const HOUR_MS: number = 60 * 60 * 1000;
const DAY_MS: number = 24 * HOUR_MS;
/** Time for a due automatic sync to start and finish. */
const GRACE_MS: number = HOUR_MS;

/** How old the last sync may be. Without automatic sync a day, since nothing else keeps it recent. */
const MAX_AGE_MS: Readonly<Record<SyncInterval, number>> = {
  off: DAY_MS,
  '6h': 6 * HOUR_MS + GRACE_MS,
  daily: DAY_MS + GRACE_MS,
  weekly: 7 * DAY_MS + GRACE_MS,
};

/** Whether the last sync of a connection that has been synced is too old to call it up to date. */
export function isOutdated(connection: BankConnection, now: number): boolean {
  if (connection.last_sync_at === null) {
    throw new Error(`Bank connection ${connection.id} has not been synced`);
  }
  return now - new Date(connection.last_sync_at).getTime() > MAX_AGE_MS[connection.sync_interval];
}
