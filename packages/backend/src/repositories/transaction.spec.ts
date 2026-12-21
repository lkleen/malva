import { describe, it, expect, beforeEach } from 'vitest';
import type { TransactionsResponse } from '@malva/shared/contracts/transactions';
import { createTestDb } from '../db/test-db';
import type { Db } from '../db/database';
import { runWithUserContext } from '../db/database';
import { PostgresTransactionRepository, TRANSACTION_COLUMNS } from './transaction';
import type { TransactionAssignResult, TransactionUpdateResult } from './transaction';
import { seedAccount, seedCategory, seedTransaction } from './testing/seed';
import { MissingReferenceError } from './repository-errors';

describe('PostgresTransactionRepository', () => {
  let db: Db;
  let repo: PostgresTransactionRepository;
  let accountId: number;

  beforeEach(async () => {
    db = await createTestDb();
    repo = new PostgresTransactionRepository();
    accountId = await seedAccount(db, {
      holder_name: 'Test',
      label: 'Main',
      account_number: '1234',
      iban: null,
      bic: null,
      currency: 'EUR',
      balance: null,
      category: null,
      balance_date: null,
      bank_connection_id: null,
      bank_account_number: null,
      bank_subaccount: null,
      type: null,
    });
  });

  describe('list', () => {
    it('returns transactions in columnar format with TRANSACTION_COLUMNS order', async () => {
      const categoryId: number = await seedCategory(db, {
        name: 'Groceries',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      const id1: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-15',
        value_date: '2024-01-15',
        amount: -50.25,
        balance: 949.75,
        counterparty_name: 'Supermarket',
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: 'Weekly shopping',
        booking_text: 'EC',
        transaction_code: '020',
        end_to_end_id: 'E2E123',
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: 'big haul',
        category_id: categoryId,
        pending: false,
        bank_reference: null,
      });

      const id2: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-16',
        value_date: '2024-01-16',
        amount: 1500.0,
        balance: 2449.75,
        counterparty_name: 'Employer Inc.',
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: 'Salary January',
        booking_text: 'Transfer',
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: null,
        category_id: null,
        pending: true,
        bank_reference: null,
      });

      const result: TransactionsResponse = await runWithUserContext(
        { user: 'test', database: db },
        () => repo.list(),
      );

      expect(result.columns).toEqual(TRANSACTION_COLUMNS);
      expect(result.rows).toHaveLength(2);

      // First row in TransactionRow field order
      expect(result.rows[0]).toEqual([
        id1, // id
        accountId, // account_id
        '2024-01-15', // booking_date (string)
        '2024-01-15', // value_date (string)
        -50.25, // amount (number)
        949.75, // balance (number)
        'Supermarket', // counterparty_name
        null, // counterparty_name2
        null, // counterparty_account
        null, // counterparty_bank_code
        'Weekly shopping', // purpose
        'EC', // booking_text
        '020', // transaction_code
        'E2E123', // end_to_end_id
        null, // purpose_code
        null, // customer_reference
        null, // mandate_id
        null, // creditor_id
        'big haul', // comment
        categoryId, // category_id
        false, // pending
        null, // bank_reference
      ]);

      // Second row
      expect(result.rows[1]).toEqual([
        id2,
        accountId,
        '2024-01-16',
        '2024-01-16',
        1500.0,
        2449.75,
        'Employer Inc.',
        null,
        null,
        null,
        'Salary January',
        'Transfer',
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        true,
        null,
      ]);
    });

    it('returns dates as YYYY-MM-DD strings', async () => {
      await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-12-31',
        value_date: '2025-01-01',
        amount: -10.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: null,
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const result: TransactionsResponse = await runWithUserContext(
        { user: 'test', database: db },
        () => repo.list(),
      );

      expect(result.rows[0]![2]).toBe('2024-12-31'); // booking_date
      expect(result.rows[0]![3]).toBe('2025-01-01'); // value_date
    });

    it('returns numeric columns as numbers', async () => {
      await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-01',
        value_date: '2024-01-01',
        amount: 123.45,
        balance: 999.99,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: null,
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const result: TransactionsResponse = await runWithUserContext(
        { user: 'test', database: db },
        () => repo.list(),
      );

      expect(typeof result.rows[0]![4]).toBe('number'); // amount
      expect(typeof result.rows[0]![5]).toBe('number'); // balance
      expect(result.rows[0]![4]).toBe(123.45);
      expect(result.rows[0]![5]).toBe(999.99);
    });

    it('returns an empty columnar response when no transactions exist', async () => {
      const result: TransactionsResponse = await runWithUserContext(
        { user: 'test', database: db },
        () => repo.list(),
      );

      expect(result).toEqual({
        columns: TRANSACTION_COLUMNS,
        rows: [],
      });
    });
  });

  describe('update', () => {
    it('updates comment and category_id when expected values match', async () => {
      const categoryId: number = await seedCategory(db, {
        name: 'Transport',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      const id: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-01',
        value_date: '2024-01-01',
        amount: -20.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: 'old comment',
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: { comment: 'old comment', category_id: null },
          next: { comment: 'new comment', category_id: categoryId },
        }),
      );

      expect(result).toBe('updated');

      // Verify the change
      const rows: { comment: string; category_id: number }[] = await db.query<{
        comment: string;
        category_id: number;
      }>('SELECT comment, category_id FROM transactions WHERE id = $1', [id]);
      expect(rows[0]).toEqual({ comment: 'new comment', category_id: categoryId });
    });

    it('returns updated for a no-op update when expected matches', async () => {
      const id: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-01',
        value_date: '2024-01-01',
        amount: -10.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: 'same',
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: { comment: 'same', category_id: null },
          next: { comment: 'same', category_id: null },
        }),
      );

      expect(result).toBe('updated');
    });

    it('returns conflict when expected comment does not match', async () => {
      const id: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-01',
        value_date: '2024-01-01',
        amount: -10.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: 'actual',
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: { comment: 'stale', category_id: null },
          next: { comment: 'new', category_id: null },
        }),
      );

      expect(result).toBe('conflict');
    });

    it('returns conflict when expected category_id does not match', async () => {
      const categoryId: number = await seedCategory(db, {
        name: 'Food',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      const id: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-01',
        value_date: '2024-01-01',
        amount: -10.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: null,
        category_id: categoryId,
        pending: false,
        bank_reference: null,
      });

      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: { comment: null, category_id: null },
          next: { comment: null, category_id: categoryId },
        }),
      );

      expect(result).toBe('conflict');
    });

    it('handles NULL comparison correctly with IS NOT DISTINCT FROM', async () => {
      const id: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-01',
        value_date: '2024-01-01',
        amount: -10.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: null,
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: { comment: null, category_id: null },
          next: { comment: 'now set', category_id: null },
        }),
      );

      expect(result).toBe('updated');
    });

    it('returns not-found when the transaction does not exist', async () => {
      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(999999, {
          expected: { comment: null, category_id: null },
          next: { comment: 'test', category_id: null },
        }),
      );

      expect(result).toBe('not-found');
    });

    it('throws MissingReferenceError for an unknown category_id', async () => {
      const id: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-01',
        value_date: '2024-01-01',
        amount: -10.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: null,
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const promise: Promise<TransactionUpdateResult> = runWithUserContext(
        { user: 'test', database: db },
        () =>
          repo.update(id, {
            expected: { comment: null, category_id: null },
            next: { comment: null, category_id: 999999 },
          }),
      );

      await expect(promise).rejects.toThrow(MissingReferenceError);
      await expect(promise).rejects.toMatchObject({ reference: 'category' });
    });
  });

  describe('assignCategory', () => {
    it('assigns category_id to multiple rows in one transaction', async () => {
      const categoryId: number = await seedCategory(db, {
        name: 'Utilities',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      const id1: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-01',
        value_date: '2024-01-01',
        amount: -50.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: 'c1',
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const id2: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-02',
        value_date: '2024-01-02',
        amount: -60.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: 'c2',
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const result: TransactionAssignResult = await runWithUserContext(
        { user: 'test', database: db },
        () =>
          repo.assignCategory({
            category_id: categoryId,
            items: [
              { id: id1, expected: { comment: 'c1', category_id: null } },
              { id: id2, expected: { comment: 'c2', category_id: null } },
            ],
          }),
      );

      expect(result).toEqual({ result: 'assigned' });

      // Verify both rows were updated
      const rows: { id: number; category_id: number }[] = await db.query<{
        id: number;
        category_id: number;
      }>('SELECT id, category_id FROM transactions WHERE id = ANY($1::int[]) ORDER BY id', [
        [id1, id2],
      ]);
      expect(rows).toEqual([
        { id: id1, category_id: categoryId },
        { id: id2, category_id: categoryId },
      ]);
    });

    it('leaves comment unchanged (only compares it)', async () => {
      const id: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-01',
        value_date: '2024-01-01',
        amount: -10.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: 'keep me',
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      await runWithUserContext({ user: 'test', database: db }, () =>
        repo.assignCategory({
          category_id: null,
          items: [{ id, expected: { comment: 'keep me', category_id: null } }],
        }),
      );

      const rows: { comment: string }[] = await db.query<{ comment: string }>(
        'SELECT comment FROM transactions WHERE id = $1',
        [id],
      );
      expect(rows[0]!.comment).toBe('keep me');
    });

    it('reports conflicts and rolls back when any row does not match expected', async () => {
      const categoryId: number = await seedCategory(db, {
        name: 'Test',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      const id1: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-01',
        value_date: '2024-01-01',
        amount: -10.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: 'c1',
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const id2: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-02',
        value_date: '2024-01-02',
        amount: -20.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: 'c2',
        category_id: categoryId,
        pending: false,
        bank_reference: null,
      });

      const result: TransactionAssignResult = await runWithUserContext(
        { user: 'test', database: db },
        () =>
          repo.assignCategory({
            category_id: categoryId,
            items: [
              { id: id1, expected: { comment: 'c1', category_id: null } },
              { id: id2, expected: { comment: 'c2', category_id: null } }, // wrong expected
            ],
          }),
      );

      expect(result).toEqual({ result: 'conflict', conflictIds: [id2] });

      // Verify rollback: neither row was changed
      const rows: { id: number; category_id: number | null }[] = await db.query<{
        id: number;
        category_id: number | null;
      }>('SELECT id, category_id FROM transactions WHERE id = ANY($1::int[]) ORDER BY id', [
        [id1, id2],
      ]);
      expect(rows).toEqual([
        { id: id1, category_id: null },
        { id: id2, category_id: categoryId },
      ]);
    });

    it('reports multiple conflicts when several rows mismatch', async () => {
      const id1: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-01',
        value_date: '2024-01-01',
        amount: -10.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: 'actual1',
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const id2: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-02',
        value_date: '2024-01-02',
        amount: -20.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: 'actual2',
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const result: TransactionAssignResult = await runWithUserContext(
        { user: 'test', database: db },
        () =>
          repo.assignCategory({
            category_id: null,
            items: [
              { id: id1, expected: { comment: 'stale1', category_id: null } },
              { id: id2, expected: { comment: 'stale2', category_id: null } },
            ],
          }),
      );

      expect(result).toEqual({ result: 'conflict', conflictIds: [id1, id2] });
    });

    it('reports a not-found row as a conflict', async () => {
      const result: TransactionAssignResult = await runWithUserContext(
        { user: 'test', database: db },
        () =>
          repo.assignCategory({
            category_id: null,
            items: [{ id: 999999, expected: { comment: null, category_id: null } }],
          }),
      );

      expect(result).toEqual({ result: 'conflict', conflictIds: [999999] });
    });

    it('throws MissingReferenceError for an unknown category_id after rollback', async () => {
      const id: number = await seedTransaction(db, {
        account_id: accountId,
        booking_date: '2024-01-01',
        value_date: '2024-01-01',
        amount: -10.0,
        balance: null,
        counterparty_name: null,
        counterparty_name2: null,
        counterparty_account: null,
        counterparty_bank_code: null,
        purpose: null,
        booking_text: null,
        transaction_code: null,
        end_to_end_id: null,
        purpose_code: null,
        customer_reference: null,
        mandate_id: null,
        creditor_id: null,
        comment: null,
        category_id: null,
        pending: false,
        bank_reference: null,
      });

      const promise: Promise<TransactionAssignResult> = runWithUserContext(
        { user: 'test', database: db },
        () =>
          repo.assignCategory({
            category_id: 999999,
            items: [{ id, expected: { comment: null, category_id: null } }],
          }),
      );

      await expect(promise).rejects.toThrow(MissingReferenceError);
      await expect(promise).rejects.toMatchObject({ reference: 'category' });

      // Verify rollback
      const rows: { category_id: number | null }[] = await db.query<{ category_id: number | null }>(
        'SELECT category_id FROM transactions WHERE id = $1',
        [id],
      );
      expect(rows[0]!.category_id).toBeNull();
    });
  });
});
