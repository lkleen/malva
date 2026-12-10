import type { Db } from '../../database';
import type { Migration } from '../migration';

/**
 * CAMT statement import: the bank's own booking reference (`AcctSvcrRef`) for duplicate
 * detection, an index for the per-account date window the merge reads, and the date an account's
 * balance was reported for, so an older statement never overwrites a newer balance.
 */
export const userMigration0002: Migration = {
  version: 2,
  name: 'statement-import',

  async up(tx: Db): Promise<void> {
    await tx.execute(`ALTER TABLE transactions ADD COLUMN bank_reference TEXT`);
    await tx.execute(
      `CREATE INDEX idx_transactions_account_booking ON transactions(account_id, booking_date)`,
    );
    await tx.execute(`ALTER TABLE accounts ADD COLUMN balance_date DATE`);
  },
};
