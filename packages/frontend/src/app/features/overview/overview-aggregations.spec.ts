import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type { CategoryAssignment } from '../../core/utils/category-matching';
import { categoryRow } from '../../core/utils/testing/category-row-fixture';
import { account, transaction } from '../transactions/testing/transaction-fixture';
import {
  currentMonthRange,
  periodIncomeAndExpenses,
  recentTransactions,
  topExpenseCategories,
  totalBalancesByCurrency,
  type CurrencyBalance,
  type ExpenseEntry,
  type PeriodSummary,
} from './overview-aggregations';

describe('overview-aggregations', () => {
  describe('totalBalancesByCurrency', () => {
    it('aggregates balances by currency', () => {
      const accounts: AccountRow[] = [
        account({ id: 1, currency: 'EUR', balance: 1000 }),
        account({ id: 2, currency: 'EUR', balance: 500 }),
        account({ id: 3, currency: 'USD', balance: 2000 }),
      ];
      const result: CurrencyBalance[] = totalBalancesByCurrency(accounts);
      expect(result).toEqual([
        { currency: 'EUR', total: 1500 },
        { currency: 'USD', total: 2000 },
      ]);
    });

    it('excludes accounts with null saldo', () => {
      const accounts: AccountRow[] = [
        account({ id: 1, currency: 'EUR', balance: 1000 }),
        account({ id: 2, currency: 'EUR', balance: null }),
        account({ id: 3, currency: 'USD', balance: 500 }),
      ];
      const result: CurrencyBalance[] = totalBalancesByCurrency(accounts);
      expect(result).toEqual([
        { currency: 'EUR', total: 1000 },
        { currency: 'USD', total: 500 },
      ]);
    });

    it('returns empty array when all accounts have null saldo', () => {
      const accounts: AccountRow[] = [
        account({ id: 1, currency: 'EUR', balance: null }),
        account({ id: 2, currency: 'USD', balance: null }),
      ];
      const result: CurrencyBalance[] = totalBalancesByCurrency(accounts);
      expect(result).toEqual([]);
    });

    it('sorts results by currency code alphabetically', () => {
      const accounts: AccountRow[] = [
        account({ id: 1, currency: 'USD', balance: 1000 }),
        account({ id: 2, currency: 'EUR', balance: 500 }),
        account({ id: 3, currency: 'GBP', balance: 300 }),
      ];
      const result: CurrencyBalance[] = totalBalancesByCurrency(accounts);
      expect(result[0].currency).toBe('EUR');
      expect(result[1].currency).toBe('GBP');
      expect(result[2].currency).toBe('USD');
    });

    it('handles negative balances', () => {
      const accounts: AccountRow[] = [
        account({ id: 1, currency: 'EUR', balance: 1000 }),
        account({ id: 2, currency: 'EUR', balance: -200 }),
      ];
      const result: CurrencyBalance[] = totalBalancesByCurrency(accounts);
      expect(result).toEqual([{ currency: 'EUR', total: 800 }]);
    });
  });

  describe('currentMonthRange', () => {
    it('returns the first and last day of the current month', () => {
      const today: Date = new Date(2026, 11, 15); // December 15, 2026
      const result: ReturnType<typeof currentMonthRange> = currentMonthRange(today);
      expect(result).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    });

    it('handles February in a leap year', () => {
      const today: Date = new Date(2024, 1, 10); // February 10, 2024
      const result: ReturnType<typeof currentMonthRange> = currentMonthRange(today);
      expect(result).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    });

    it('handles February in a non-leap year', () => {
      const today: Date = new Date(2026, 1, 10); // February 10, 2026
      const result: ReturnType<typeof currentMonthRange> = currentMonthRange(today);
      expect(result).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    });

    it('handles January', () => {
      const today: Date = new Date(2026, 0, 20); // January 20, 2026
      const result: ReturnType<typeof currentMonthRange> = currentMonthRange(today);
      expect(result).toEqual({ from: '2026-01-01', to: '2026-01-31' });
    });

    it('handles December', () => {
      const today: Date = new Date(2026, 11, 1); // December 1, 2026
      const result: ReturnType<typeof currentMonthRange> = currentMonthRange(today);
      expect(result).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    });
  });

  describe('periodIncomeAndExpenses', () => {
    const range: { from: string; to: string } = { from: '2026-12-01', to: '2026-12-31' };

    it('sums income and expenses within the range', () => {
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-05', amount: 1000 }),
        transaction({ id: 2, value_date: '2026-12-10', amount: -200 }),
        transaction({ id: 3, value_date: '2026-12-15', amount: 500 }),
        transaction({ id: 4, value_date: '2026-12-20', amount: -100 }),
      ];
      const assignment: CategoryAssignment = { byTransactionId: new Map(), invalidPatterns: [] };
      const categoriesById: Map<number, CategoryRow> = new Map<number, CategoryRow>();
      const result: PeriodSummary = periodIncomeAndExpenses(transactions, {
        assignment,
        categoriesById,
        range,
      });
      expect(result).toEqual({ income: 1500, expenses: 300 });
    });

    it('excludes transactions outside the range', () => {
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-11-30', amount: 1000 }),
        transaction({ id: 2, value_date: '2026-12-05', amount: 500 }),
        transaction({ id: 3, value_date: '2027-01-01', amount: 300 }),
      ];
      const assignment: CategoryAssignment = { byTransactionId: new Map(), invalidPatterns: [] };
      const categoriesById: Map<number, CategoryRow> = new Map<number, CategoryRow>();
      const result: PeriodSummary = periodIncomeAndExpenses(transactions, {
        assignment,
        categoriesById,
        range,
      });
      expect(result).toEqual({ income: 500, expenses: 0 });
    });

    it('includes transactions on range boundaries', () => {
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-01', amount: 100 }),
        transaction({ id: 2, value_date: '2026-12-31', amount: -50 }),
      ];
      const assignment: CategoryAssignment = { byTransactionId: new Map(), invalidPatterns: [] };
      const categoriesById: Map<number, CategoryRow> = new Map<number, CategoryRow>();
      const result: PeriodSummary = periodIncomeAndExpenses(transactions, {
        assignment,
        categoriesById,
        range,
      });
      expect(result).toEqual({ income: 100, expenses: 50 });
    });

    it('returns zero for empty transactions', () => {
      const transactions: TransactionRow[] = [];
      const assignment: CategoryAssignment = { byTransactionId: new Map(), invalidPatterns: [] };
      const categoriesById: Map<number, CategoryRow> = new Map<number, CategoryRow>();
      const result: PeriodSummary = periodIncomeAndExpenses(transactions, {
        assignment,
        categoriesById,
        range,
      });
      expect(result).toEqual({ income: 0, expenses: 0 });
    });

    it('ignores zero-amount transactions', () => {
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-05', amount: 0 }),
        transaction({ id: 2, value_date: '2026-12-10', amount: 100 }),
      ];
      const assignment: CategoryAssignment = { byTransactionId: new Map(), invalidPatterns: [] };
      const categoriesById: Map<number, CategoryRow> = new Map<number, CategoryRow>();
      const result: PeriodSummary = periodIncomeAndExpenses(transactions, {
        assignment,
        categoriesById,
        range,
      });
      expect(result).toEqual({ income: 100, expenses: 0 });
    });

    it('excludes transactions in categories flagged skip-in-reports', () => {
      const category1: CategoryRow = categoryRow({ id: 1, skip_in_reports: true }); // Skip flag
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-05', amount: -100 }),
        transaction({ id: 2, value_date: '2026-12-10', amount: -200 }),
      ];
      const assignment: CategoryAssignment = {
        byTransactionId: new Map([
          [1, category1],
          [2, null],
        ]),
        invalidPatterns: [],
      };
      const categoriesById: Map<number, CategoryRow> = new Map([[1, category1]]);
      const result: PeriodSummary = periodIncomeAndExpenses(transactions, {
        assignment,
        categoriesById,
        range,
      });
      expect(result).toEqual({ income: 0, expenses: 200 });
    });

    it('excludes transactions in child of category flagged skip-in-reports', () => {
      const parent: CategoryRow = categoryRow({ id: 1, parent_id: null, skip_in_reports: true });
      const child: CategoryRow = categoryRow({ id: 2, parent_id: 1, skip_in_reports: false });
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-05', amount: -100 }),
        transaction({ id: 2, value_date: '2026-12-10', amount: -200 }),
      ];
      const assignment: CategoryAssignment = {
        byTransactionId: new Map([
          [1, child],
          [2, null],
        ]),
        invalidPatterns: [],
      };
      const categoriesById: Map<number, CategoryRow> = new Map([
        [1, parent],
        [2, child],
      ]);
      const result: PeriodSummary = periodIncomeAndExpenses(transactions, {
        assignment,
        categoriesById,
        range,
      });
      expect(result).toEqual({ income: 0, expenses: 200 });
    });

    it('includes uncategorised transactions even when other categories are skipped', () => {
      const category1: CategoryRow = categoryRow({ id: 1, skip_in_reports: true });
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-05', amount: -100 }),
        transaction({ id: 2, value_date: '2026-12-10', amount: -200 }),
      ];
      const assignment: CategoryAssignment = {
        byTransactionId: new Map([
          [1, category1],
          [2, null],
        ]),
        invalidPatterns: [],
      };
      const categoriesById: Map<number, CategoryRow> = new Map([[1, category1]]);
      const result: PeriodSummary = periodIncomeAndExpenses(transactions, {
        assignment,
        categoriesById,
        range,
      });
      expect(result).toEqual({ income: 0, expenses: 200 });
    });
  });

  describe('topExpenseCategories', () => {
    const range: { from: string; to: string } = { from: '2026-12-01', to: '2026-12-31' };
    const category1: CategoryRow = categoryRow({ id: 1, name: 'Food' });
    const category2: CategoryRow = categoryRow({ id: 2, name: 'Transport' });
    const category3: CategoryRow = categoryRow({ id: 3, name: 'Entertainment' });

    it('returns top N expense categories by amount', () => {
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-05', amount: -300 }),
        transaction({ id: 2, value_date: '2026-12-10', amount: -150 }),
        transaction({ id: 3, value_date: '2026-12-15', amount: -50 }),
        transaction({ id: 4, value_date: '2026-12-20', amount: -100 }),
      ];
      const assignment: CategoryAssignment = {
        byTransactionId: new Map([
          [1, category1],
          [2, category2],
          [3, category3],
          [4, category1],
        ]),
        invalidPatterns: [],
      };
      const categoriesById: Map<number, CategoryRow> = new Map([
        [1, category1],
        [2, category2],
        [3, category3],
      ]);
      const result: ExpenseEntry[] = topExpenseCategories(transactions, assignment, {
        range,
        topN: 3,
        categoriesById,
      });
      expect(result).toEqual([
        { category: category1, amount: 400 },
        { category: category2, amount: 150 },
        { category: category3, amount: 50 },
      ]);
    });

    it('respects the topN limit', () => {
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-05', amount: -300 }),
        transaction({ id: 2, value_date: '2026-12-10', amount: -200 }),
        transaction({ id: 3, value_date: '2026-12-15', amount: -100 }),
      ];
      const assignment: CategoryAssignment = {
        byTransactionId: new Map([
          [1, category1],
          [2, category2],
          [3, category3],
        ]),
        invalidPatterns: [],
      };
      const categoriesById: Map<number, CategoryRow> = new Map([
        [1, category1],
        [2, category2],
        [3, category3],
      ]);
      const result: ExpenseEntry[] = topExpenseCategories(transactions, assignment, {
        range,
        topN: 2,
        categoriesById,
      });
      expect(result.length).toBe(2);
      expect(result[0]).toEqual({ category: category1, amount: 300 });
      expect(result[1]).toEqual({ category: category2, amount: 200 });
    });

    it('includes uncategorised when transactions have no category', () => {
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-05', amount: -300 }),
        transaction({ id: 2, value_date: '2026-12-10', amount: -100 }),
      ];
      const assignment: CategoryAssignment = {
        byTransactionId: new Map([
          [1, category1],
          [2, null],
        ]),
        invalidPatterns: [],
      };
      const categoriesById: Map<number, CategoryRow> = new Map([[1, category1]]);
      const result: ExpenseEntry[] = topExpenseCategories(transactions, assignment, {
        range,
        topN: 5,
        categoriesById,
      });
      expect(result).toEqual([
        { category: category1, amount: 300 },
        { uncategorised: true, amount: 100 },
      ]);
    });

    it('excludes income transactions (positive betrag)', () => {
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-05', amount: 1000 }),
        transaction({ id: 2, value_date: '2026-12-10', amount: -200 }),
      ];
      const assignment: CategoryAssignment = {
        byTransactionId: new Map([
          [1, category1],
          [2, category2],
        ]),
        invalidPatterns: [],
      };
      const categoriesById: Map<number, CategoryRow> = new Map([
        [1, category1],
        [2, category2],
      ]);
      const result: ExpenseEntry[] = topExpenseCategories(transactions, assignment, {
        range,
        topN: 5,
        categoriesById,
      });
      expect(result).toEqual([{ category: category2, amount: 200 }]);
    });

    it('filters by date range', () => {
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-11-30', amount: -500 }),
        transaction({ id: 2, value_date: '2026-12-05', amount: -200 }),
        transaction({ id: 3, value_date: '2027-01-01', amount: -300 }),
      ];
      const assignment: CategoryAssignment = {
        byTransactionId: new Map([
          [1, category1],
          [2, category1],
          [3, category1],
        ]),
        invalidPatterns: [],
      };
      const categoriesById: Map<number, CategoryRow> = new Map([[1, category1]]);
      const result: ExpenseEntry[] = topExpenseCategories(transactions, assignment, {
        range,
        topN: 5,
        categoriesById,
      });
      expect(result).toEqual([{ category: category1, amount: 200 }]);
    });

    it('excludes transactions in categories flagged skip-in-reports', () => {
      const skippedCategory: CategoryRow = categoryRow({
        id: 4,
        name: 'Skipped',
        skip_in_reports: true,
      });
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-05', amount: -300 }),
        transaction({ id: 2, value_date: '2026-12-10', amount: -500 }),
      ];
      const assignment: CategoryAssignment = {
        byTransactionId: new Map([
          [1, category1],
          [2, skippedCategory],
        ]),
        invalidPatterns: [],
      };
      const categoriesById: Map<number, CategoryRow> = new Map([
        [1, category1],
        [4, skippedCategory],
      ]);
      const result: ExpenseEntry[] = topExpenseCategories(transactions, assignment, {
        range,
        topN: 5,
        categoriesById,
      });
      expect(result).toEqual([{ category: category1, amount: 300 }]);
    });

    it('excludes transactions in child of category flagged skip-in-reports', () => {
      const parent: CategoryRow = categoryRow({ id: 10, parent_id: null, skip_in_reports: true });
      const child: CategoryRow = categoryRow({ id: 11, parent_id: 10, skip_in_reports: false });
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-05', amount: -300 }),
        transaction({ id: 2, value_date: '2026-12-10', amount: -200 }),
      ];
      const assignment: CategoryAssignment = {
        byTransactionId: new Map([
          [1, category1],
          [2, child],
        ]),
        invalidPatterns: [],
      };
      const categoriesById: Map<number, CategoryRow> = new Map([
        [1, category1],
        [10, parent],
        [11, child],
      ]);
      const result: ExpenseEntry[] = topExpenseCategories(transactions, assignment, {
        range,
        topN: 5,
        categoriesById,
      });
      expect(result).toEqual([{ category: category1, amount: 300 }]);
    });

    it('includes uncategorised even when categories are skipped', () => {
      const skippedCategory: CategoryRow = categoryRow({ id: 4, skip_in_reports: true });
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-05', amount: -300 }),
        transaction({ id: 2, value_date: '2026-12-10', amount: -100 }),
      ];
      const assignment: CategoryAssignment = {
        byTransactionId: new Map([
          [1, skippedCategory],
          [2, null],
        ]),
        invalidPatterns: [],
      };
      const categoriesById: Map<number, CategoryRow> = new Map([[4, skippedCategory]]);
      const result: ExpenseEntry[] = topExpenseCategories(transactions, assignment, {
        range,
        topN: 5,
        categoriesById,
      });
      expect(result).toEqual([{ uncategorised: true, amount: 100 }]);
    });
  });

  describe('recentTransactions', () => {
    it('returns the N most recent transactions sorted by valuta desc', () => {
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-01' }),
        transaction({ id: 2, value_date: '2026-12-15' }),
        transaction({ id: 3, value_date: '2026-12-10' }),
        transaction({ id: 4, value_date: '2026-12-20' }),
      ];
      const result: readonly TransactionRow[] = recentTransactions(transactions, 3);
      expect(result.length).toBe(3);
      expect(result[0].value_date).toBe('2026-12-20');
      expect(result[1].value_date).toBe('2026-12-15');
      expect(result[2].value_date).toBe('2026-12-10');
    });

    it('breaks ties by id descending', () => {
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-15' }),
        transaction({ id: 2, value_date: '2026-12-15' }),
        transaction({ id: 3, value_date: '2026-12-15' }),
      ];
      const result: readonly TransactionRow[] = recentTransactions(transactions, 3);
      expect(result[0].id).toBe(3);
      expect(result[1].id).toBe(2);
      expect(result[2].id).toBe(1);
    });

    it('returns all transactions when count exceeds length', () => {
      const transactions: TransactionRow[] = [
        transaction({ id: 1, value_date: '2026-12-01' }),
        transaction({ id: 2, value_date: '2026-12-02' }),
      ];
      const result: readonly TransactionRow[] = recentTransactions(transactions, 10);
      expect(result.length).toBe(2);
    });

    it('returns empty array for empty input', () => {
      const transactions: TransactionRow[] = [];
      const result: readonly TransactionRow[] = recentTransactions(transactions, 5);
      expect(result).toEqual([]);
    });
  });
});
