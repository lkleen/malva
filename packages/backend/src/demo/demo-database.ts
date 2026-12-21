import { logger } from '../logging/logger';
import { PGlite } from '@electric-sql/pglite';
import { PgliteDb } from '../db/database';
import type { Db } from '../db/database';
import { userMigrations } from '../db/migrations/user';
import { loadDemoDataset } from './demo-dataset';
import type { DemoDataset } from './demo-dataset';
import { demoDatePresets } from './demo-date-presets';
import { DATE_PRESETS_SETTING_KEY } from '../settings/date-presets';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type { DatePresetList } from '@malva/shared/contracts/user-settings';
import type { TaxTag } from '@malva/shared/contracts/tax-tags';

/** Batch size for multi-row INSERTs: balances payload size with number of statements. */
const INSERT_BATCH_SIZE: number = 500;

/**
 * Creates an in-memory PGlite database seeded with the demo dataset. All users share the same
 * in-memory database instance.
 */
export async function createDemoDatabase(demoDataPath: string): Promise<Db> {
  const started: number = Date.now();
  const dataset: DemoDataset = loadDemoDataset(demoDataPath);

  const pglite: PGlite = await PGlite.create({ dataDir: 'memory://' });
  const db: Db = new PgliteDb(pglite);

  // Run user migrations, in order
  for (const migration of userMigrations) {
    await migration.up(db);
  }

  // Seed all data in one transaction
  await db.transaction(async (tx: Db): Promise<void> => {
    // Seed accounts
    await seedAccounts(tx, dataset.accounts);

    // Seed categories (parents before children)
    await seedCategories(tx, dataset.categories);

    // Seed transactions
    await seedTransactions(tx, dataset.transactions);

    // Seed tax tags
    await seedTaxTags(tx, dataset.taxTags);

    // Update sequences to continue after seeded IDs
    await updateSequence(tx, 'accounts', 'id');
    await updateSequence(tx, 'categories', 'id');
    await updateSequence(tx, 'transactions', 'id');

    // Store date presets (all users share the same database)
    const presets: DatePresetList = demoDatePresets(dataset.generatedAt);
    await tx.execute(
      `INSERT INTO settings (key, value, updated_at)
       VALUES ($1, $2, now())`,
      [DATE_PRESETS_SETTING_KEY, JSON.stringify(presets)],
    );
  });

  const elapsed: number = Date.now() - started;
  logger.info(
    {
      accounts: dataset.accounts.length,
      categories: dataset.categories.length,
      transactions: dataset.transactions.length,
      taxTags: dataset.taxTags.length,
      elapsedMs: elapsed,
    },
    'Demo database seeded',
  );

  return db;
}

async function seedAccounts(tx: Db, accounts: readonly AccountRow[]): Promise<void> {
  for (let i: number = 0; i < accounts.length; i += INSERT_BATCH_SIZE) {
    const batch: readonly AccountRow[] = accounts.slice(i, i + INSERT_BATCH_SIZE);
    const values: string[] = [];
    const params: unknown[] = [];
    let paramIndex: number = 1;

    for (const account of batch) {
      values.push(
        `($${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, ` +
          `$${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, ` +
          `$${paramIndex++}, $${paramIndex++}, $${paramIndex++}, NULL, NULL, NULL)`,
      );
      params.push(
        account.id,
        account.holder_name,
        account.label,
        account.account_number,
        account.iban,
        account.bic,
        account.currency,
        account.balance,
        account.balance_date,
        account.category,
        account.type,
      );
    }

    await tx.execute(
      `INSERT INTO accounts (id, holder_name, label, account_number, iban, bic, currency, balance, balance_date, category, type, bank_connection_id, bank_account_number, bank_subaccount)
       VALUES ${values.join(', ')}`,
      params,
    );
  }
}

async function seedCategories(tx: Db, categories: readonly CategoryRow[]): Promise<void> {
  // Sort categories: roots first (parent_id = null), then by id to ensure parents come before children
  const sorted: CategoryRow[] = [...categories].sort((a: CategoryRow, b: CategoryRow): number => {
    if (a.parent_id === null && b.parent_id !== null) return -1;
    if (a.parent_id !== null && b.parent_id === null) return 1;
    return a.id - b.id;
  });

  for (let i: number = 0; i < sorted.length; i += INSERT_BATCH_SIZE) {
    const batch: readonly CategoryRow[] = sorted.slice(i, i + INSERT_BATCH_SIZE);
    const values: string[] = [];
    const params: unknown[] = [];
    let paramIndex: number = 1;

    for (const category of batch) {
      values.push(
        `($${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, ` +
          `$${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, ` +
          `$${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++})`,
      );
      params.push(
        category.id,
        category.name,
        category.parent_id,
        category.number,
        category.pattern,
        category.is_regex,
        category.kind,
        category.color,
        category.comment,
        category.account_id,
        category.account_category,
        category.skip_in_reports,
      );
    }

    await tx.execute(
      `INSERT INTO categories (id, name, parent_id, number, pattern, is_regex, kind, color, comment, account_id, account_category, skip_in_reports)
       VALUES ${values.join(', ')}`,
      params,
    );
  }
}

async function seedTransactions(tx: Db, transactions: readonly TransactionRow[]): Promise<void> {
  for (let i: number = 0; i < transactions.length; i += INSERT_BATCH_SIZE) {
    const batch: readonly TransactionRow[] = transactions.slice(i, i + INSERT_BATCH_SIZE);
    const values: string[] = [];
    const params: unknown[] = [];
    let paramIndex: number = 1;

    for (const transaction of batch) {
      values.push(
        `($${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, ` +
          `$${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, ` +
          `$${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, ` +
          `$${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, ` +
          `$${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, ` +
          `$${paramIndex++})`,
      );
      params.push(
        transaction.id,
        transaction.account_id,
        transaction.booking_date,
        transaction.value_date,
        transaction.amount,
        transaction.balance,
        transaction.counterparty_name,
        transaction.counterparty_name2,
        transaction.counterparty_account,
        transaction.counterparty_bank_code,
        transaction.purpose,
        transaction.booking_text,
        transaction.transaction_code,
        transaction.end_to_end_id,
        transaction.purpose_code,
        transaction.customer_reference,
        transaction.mandate_id,
        transaction.creditor_id,
        transaction.comment,
        transaction.category_id,
        transaction.pending,
        transaction.bank_reference,
      );
    }

    await tx.execute(
      `INSERT INTO transactions (id, account_id, booking_date, value_date, amount, balance, counterparty_name, counterparty_name2, counterparty_account, counterparty_bank_code, purpose, booking_text, transaction_code, end_to_end_id, purpose_code, customer_reference, mandate_id, creditor_id, comment, category_id, pending, bank_reference)
       VALUES ${values.join(', ')}`,
      params,
    );
  }
}

async function seedTaxTags(tx: Db, taxTags: readonly TaxTag[]): Promise<void> {
  for (const tag of taxTags) {
    await tx.execute(
      `INSERT INTO category_tax_tags (category_id, code, updated_at)
       VALUES ($1, $2, now())`,
      [tag.category_id, tag.code],
    );
  }
}

async function updateSequence(tx: Db, table: string, column: string): Promise<void> {
  await tx.execute(
    `SELECT setval(pg_get_serial_sequence($1, $2), (SELECT max(${column}) FROM ${table}))`,
    [table, column],
  );
}
