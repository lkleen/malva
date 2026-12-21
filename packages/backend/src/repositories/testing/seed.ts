import type { Db } from '../../db/database';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type { TaxSection } from '@malva/shared/contracts/tax-tags';

/** Seed an account directly with SQL; returns the auto-generated id. */
export async function seedAccount(db: Db, account: Omit<AccountRow, 'id'>): Promise<number> {
  const rows: { id: number }[] = await db.query<{ id: number }>(
    `INSERT INTO accounts (holder_name, label, account_number, iban, bic, currency, balance, balance_date, category, type, bank_connection_id, bank_account_number, bank_subaccount)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING id`,
    [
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
      account.bank_connection_id,
      account.bank_account_number,
      account.bank_subaccount,
    ],
  );
  const id: number = rows[0]?.id;
  if (id === undefined) {
    throw new Error('Account insert did not return an id');
  }
  return id;
}

/** Seed a category directly with SQL; returns the auto-generated id. */
export async function seedCategory(db: Db, category: Omit<CategoryRow, 'id'>): Promise<number> {
  const rows: { id: number }[] = await db.query<{ id: number }>(
    `INSERT INTO categories (name, parent_id, number, pattern, is_regex, kind, color, comment, account_id, account_category, skip_in_reports)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id`,
    [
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
    ],
  );
  const id: number = rows[0]?.id;
  if (id === undefined) {
    throw new Error('Category insert did not return an id');
  }
  return id;
}

/** Seed a transaction directly with SQL; returns the auto-generated id. */
export async function seedTransaction(
  db: Db,
  transaction: Omit<TransactionRow, 'id'>,
): Promise<number> {
  const rows: { id: number }[] = await db.query<{ id: number }>(
    `INSERT INTO transactions (account_id, booking_date, value_date, amount, balance, counterparty_name, counterparty_name2, counterparty_account, counterparty_bank_code, purpose, booking_text, transaction_code, end_to_end_id, purpose_code, customer_reference, mandate_id, creditor_id, comment, category_id, pending, bank_reference)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
     RETURNING id`,
    [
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
    ],
  );
  const id: number = rows[0]?.id;
  if (id === undefined) {
    throw new Error('Transaction insert did not return an id');
  }
  return id;
}

/** Seed a tax section directly with SQL. */
export async function seedTaxSection(db: Db, section: TaxSection): Promise<void> {
  await db.execute(
    `INSERT INTO tax_sections (code, name, form, belongs, excludes, receipts, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      section.code,
      section.name,
      section.form,
      section.belongs,
      section.excludes,
      section.receipts,
      section.note,
    ],
  );
}

/** Seed a tax tag directly with SQL. */
export async function seedTaxTag(db: Db, categoryId: number, code: string): Promise<void> {
  await db.execute(
    `INSERT INTO category_tax_tags (category_id, code, updated_at)
     VALUES ($1, $2, now())`,
    [categoryId, code],
  );
}
