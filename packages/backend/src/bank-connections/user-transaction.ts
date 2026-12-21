import { currentUser, getDb, runWithUserContext } from '../db/database';
import type { Db } from '../db/database';
import { UserBusyError, whileUserBusy } from '../db/user-activity';
import { BankConnectionServiceError } from './bank-connection-error';

/**
 * Runs `fn` in one transaction on the current user's database, with the transaction as the
 * context's database: every repository call inside (they all use `getDb()`) joins it.
 */
export function inUserTransaction<T>(fn: () => Promise<T>): Promise<T> {
  const user: string = currentUser();
  return getDb().transaction((tx: Db): Promise<T> =>
    runWithUserContext({ user, database: tx }, fn),
  );
}

/**
 * Locks `accounts` and `transactions` in the order and mode every writer of them takes (the CAMT
 * import, the sync's merge, linking, removing a connection), so they serialize instead of
 * deadlocking. Call it first inside the transaction.
 */
export async function lockAccountTables(): Promise<void> {
  await getDb().execute('LOCK TABLE accounts, transactions IN SHARE ROW EXCLUSIVE MODE');
}

/**
 * `whileUserBusy` for a bank-connection write: `BankConnectionServiceError('busy')` while the
 * user's database is being reconfigured.
 */
export async function whileBusy<T>(user: string, work: () => Promise<T>): Promise<T> {
  try {
    return await whileUserBusy(user, work);
  } catch (error: unknown) {
    if (error instanceof UserBusyError) throw busyUserError();
    throw error;
  }
}

export function busyUserError(): BankConnectionServiceError {
  return new BankConnectionServiceError('busy', "The user's database is being reconfigured");
}

/** Requires that the caller runs in `user`'s context, since every repository uses `getDb()`. */
export function requireUserContext(user: string): void {
  if (currentUser() !== user) {
    throw new Error('A bank-connection service was called outside the user context of its user');
  }
}
