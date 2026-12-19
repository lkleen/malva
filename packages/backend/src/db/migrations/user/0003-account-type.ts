import type { Db } from '../../database';
import type { Migration } from '../migration';

/**
 * The account's type (checking, savings, credit card, …), chosen by the user. Existing accounts
 * start without one: neither Hibiscus nor the banks report a type that can be trusted.
 */
export const userMigration0003: Migration = {
  version: 3,
  name: 'account-type',

  async up(tx: Db): Promise<void> {
    await tx.execute(
      `ALTER TABLE accounts ADD COLUMN type TEXT
         CHECK (type IN ('checking', 'savings', 'credit_card', 'securities', 'loan', 'other'))`,
    );
  },
};
