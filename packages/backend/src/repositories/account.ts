import type { AccountRow } from '@malva/shared/contracts/accounts';
import { getDb } from '../db/database';

/** Read access to the `accounts` table. */
export interface AccountRepository {
  /** Every account, ordered by `label`, then `id`. */
  list(): Promise<AccountRow[]>;
}

export class PostgresAccountRepository implements AccountRepository {
  async list(): Promise<AccountRow[]> {
    const db = getDb();
    const rows = await db.query<AccountRow>(
      `SELECT id, holder_name, label, account_number, iban, bic, currency, balance, balance_date, category
       FROM accounts
       ORDER BY label NULLS LAST, id`,
    );
    return rows;
  }
}
