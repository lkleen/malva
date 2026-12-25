import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type { CategoryAssignment } from '../../core/utils/category-matching';
import { isSkippedInReports } from '../../core/utils/category-report-flags';
import { type DateRange, isInRange } from '../../core/utils/date-range';

/** Total balance per currency. Null balance means excluded and is not included in the total. */
export interface CurrencyBalance {
  readonly currency: string;
  readonly total: number;
}

/** Income and expense totals for a period. */
export interface PeriodSummary {
  readonly income: number;
  readonly expenses: number;
}

/** A category with its total expense amount (absolute value). */
export interface CategoryExpense {
  readonly category: CategoryRow;
  readonly amount: number;
}

/** Uncategorised transactions expense entry. */
export interface UncategorisedExpense {
  readonly uncategorised: true;
  readonly amount: number;
}

/** An expense entry: either a category with its total or the uncategorised synthetic entry. */
export type ExpenseEntry = CategoryExpense | UncategorisedExpense;

/**
 * Aggregates account balances by currency. Accounts with `null` balance are excluded (not counted
 * toward any total).
 */
export function totalBalancesByCurrency(accounts: readonly AccountRow[]): CurrencyBalance[] {
  const totals = new Map<string, number>();
  for (const account of accounts) {
    if (account.balance === null) continue;
    const current: number = totals.get(account.currency) ?? 0;
    totals.set(account.currency, current + account.balance);
  }
  return Array.from(totals.entries())
    .map(([currency, total]): CurrencyBalance => ({ currency, total }))
    .sort((a: CurrencyBalance, b: CurrencyBalance): number => a.currency.localeCompare(b.currency));
}

export interface PeriodSummaryOptions {
  readonly assignment: CategoryAssignment;
  readonly categoriesById: ReadonlyMap<number, CategoryRow>;
  /** Booking dates; `null` = all. */
  readonly range: DateRange | null;
}

/**
 * Sums income and expenses for transactions whose `booking_date` falls within the given date range
 * (inclusive on both ends). Positive `amount` = income, negative = expense. Transactions whose
 * assigned category (or any ancestor) is flagged "skip in reports" are excluded; uncategorised
 * transactions are included.
 */
export function periodIncomeAndExpenses(
  transactions: readonly TransactionRow[],
  options: PeriodSummaryOptions,
): PeriodSummary {
  const { assignment, categoriesById, range } = options;
  let income = 0;
  let expenses = 0;
  for (const t of transactions) {
    if (range !== null && !isInRange(t.booking_date, range)) continue;
    const category: CategoryRow | null | undefined = assignment.byTransactionId.get(t.id);
    if (category !== null && category !== undefined && isSkippedInReports(category, categoriesById))
      continue;
    if (t.amount > 0) income += t.amount;
    else if (t.amount < 0) expenses += Math.abs(t.amount);
  }
  return { income, expenses };
}

export interface TopCategoriesOptions {
  /** Booking dates; `null` = all. */
  readonly range: DateRange | null;
  readonly topN: number;
  readonly categoriesById: ReadonlyMap<number, CategoryRow>;
}

/**
 * Returns the top N expense categories by total amount (absolute value of negative `amount`),
 * sorted descending by amount. Only transactions within the given date range are included.
 * Transactions whose assigned category (or any ancestor) is flagged "skip in reports" are excluded.
 * Includes an "uncategorised" synthetic entry if any uncategorised transaction in the range has
 * expenses.
 */
export function topExpenseCategories(
  transactions: readonly TransactionRow[],
  assignment: CategoryAssignment,
  options: TopCategoriesOptions,
): ExpenseEntry[] {
  const { range, topN, categoriesById } = options;
  const categoryTotals = new Map<number, { category: CategoryRow; amount: number }>();
  let uncategorisedTotal = 0;

  for (const t of transactions) {
    if (range !== null && !isInRange(t.booking_date, range)) continue;
    if (t.amount >= 0) continue; // Only expenses
    const amount: number = Math.abs(t.amount);
    const category: CategoryRow | null | undefined = assignment.byTransactionId.get(t.id);
    if (category === null || category === undefined) {
      uncategorisedTotal += amount;
    } else {
      if (isSkippedInReports(category, categoriesById)) continue;
      const existing = categoryTotals.get(category.id);
      if (existing) {
        categoryTotals.set(category.id, { category, amount: existing.amount + amount });
      } else {
        categoryTotals.set(category.id, { category, amount });
      }
    }
  }

  const entries: ExpenseEntry[] = Array.from(categoryTotals.values()).map(
    ({ category, amount }): CategoryExpense => ({ category, amount }),
  );

  if (uncategorisedTotal > 0) {
    entries.push({ uncategorised: true, amount: uncategorisedTotal });
  }

  return entries.sort((a, b): number => b.amount - a.amount).slice(0, topN);
}

/**
 * Returns the N most recent transactions booked within `range` (`null` = all dates), the latest
 * `booking_date` first, ties broken by `id` descending.
 */
export function recentTransactions(
  transactions: readonly TransactionRow[],
  options: { readonly range: DateRange | null; readonly count: number },
): readonly TransactionRow[] {
  const { range, count } = options;
  return transactions
    .filter((t: TransactionRow): boolean => range === null || isInRange(t.booking_date, range))
    .sort((a: TransactionRow, b: TransactionRow): number => {
      const byDate: number = b.booking_date.localeCompare(a.booking_date);
      return byDate !== 0 ? byDate : b.id - a.id;
    })
    .slice(0, count);
}
