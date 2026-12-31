import { getDb } from '../db/database';
import { BusyError, whileBusy } from '../db/activity';
import { BankConnectionServiceError } from './bank-connection-error';

/**
 * Locks `accounts` and `transactions` in the order and mode every writer of them takes (the CAMT
 * import, the sync's merge, linking, removing a connection), so they serialize instead of
 * deadlocking. Call it first inside the transaction.
 */
export async function lockAccountTables(): Promise<void> {
  await getDb().execute('LOCK TABLE accounts, transactions IN SHARE ROW EXCLUSIVE MODE');
}

/**
 * `whileBusy` for a bank-connection write: `BankConnectionServiceError('busy')` while the database
 * is being reconfigured.
 */
export async function whileWriting<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await whileBusy(work);
  } catch (error: unknown) {
    if (error instanceof BusyError) throw reconfiguringError();
    throw error;
  }
}

export function reconfiguringError(): BankConnectionServiceError {
  return new BankConnectionServiceError('busy', 'The database is being reconfigured');
}
