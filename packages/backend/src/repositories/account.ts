import type { AccountRow, AccountTypeUpdateRequest } from '@malva/shared/contracts/accounts';
import { getDb } from '../db/database';
import type { Db } from '../db/database';

/** `not-found`: no such account; `conflict`: its type is no longer the `expected` one. */
export type AccountTypeUpdateResult = 'updated' | 'not-found' | 'conflict';

/** Access to the `accounts` table. */
export interface AccountRepository {
  /** Every account, ordered by `label`, then `id`. */
  list(): Promise<AccountRow[]>;
  /** Sets the account's type while it still holds `expected`. */
  updateType(id: number, request: AccountTypeUpdateRequest): Promise<AccountTypeUpdateResult>;
}

export class PostgresAccountRepository implements AccountRepository {
  async list(): Promise<AccountRow[]> {
    const db: Db = getDb();
    const rows: AccountRow[] = await db.query<AccountRow>(
      `SELECT id, holder_name, label, account_number, iban, bic, currency, balance, balance_date, category, type, bank_connection_id, bank_account_number, bank_subaccount
       FROM accounts
       ORDER BY label NULLS LAST, id`,
    );
    return rows;
  }

  async updateType(
    id: number,
    request: AccountTypeUpdateRequest,
  ): Promise<AccountTypeUpdateResult> {
    const db: Db = getDb();
    // One statement: the guard and the write cannot be separated by another writer.
    const affected: number = await db.execute(
      `UPDATE accounts SET type = $1 WHERE id = $2 AND type IS NOT DISTINCT FROM $3`,
      [request.next, id, request.expected],
    );
    if (affected === 1) return 'updated';
    if (affected !== 0) throw new Error(`Updating account ${id} affected ${affected} rows`);
    const existing: { id: number }[] = await db.query<{ id: number }>(
      'SELECT id FROM accounts WHERE id = $1',
      [id],
    );
    return existing.length === 0 ? 'not-found' : 'conflict';
  }
}
