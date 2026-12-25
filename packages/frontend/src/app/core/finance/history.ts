import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type { DateRange } from '../utils/date-range';

/** Income and expenses of one calendar month or year. */
export interface HistoryBucket {
  /** `YYYY-MM` or `YYYY`. */
  readonly key: string;
  readonly income: number;
  /** As a positive number. */
  readonly expenses: number;
  /** Whether the period covers it, at least in part. */
  readonly inPeriod: boolean;
}

/** At least this many months are shown, so that a single month can be compared. */
const MIN_MONTHS = 12;
/** With more months than this, years are shown instead: the bars would be too thin to tell apart. */
const MAX_MONTHS = 36;

const monthIndex = (iso: string): number =>
  Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;

function monthKey(index: number): string {
  const year: string = String(Math.floor(index / 12)).padStart(4, '0');
  return `${year}-${String((index % 12) + 1).padStart(2, '0')}`;
}

export interface HistoryInput {
  readonly transactions: readonly TransactionRow[];
  /** The shared period; `null` = all dates. */
  readonly range: DateRange | null;
  /** ISO date; months after it are only shown when something is booked there. */
  readonly today: string;
}

/**
 * The months around the period by booking date: the period itself, and as many before it as it takes
 * to show a year. It never starts before the first transaction. Long periods are shown by year.
 */
export function historyBuckets({ transactions, range, today }: HistoryInput): HistoryBucket[] {
  if (transactions.length === 0) return [];
  let first: string = transactions[0].booking_date;
  let last: string = first;
  for (const { booking_date: date } of transactions) {
    if (date < first) first = date;
    if (date > last) last = date;
  }
  const latest: number = Math.max(monthIndex(last), monthIndex(today));
  const from: number = range?.from ? monthIndex(range.from) : monthIndex(first);
  const end: number = Math.min(range?.to ? monthIndex(range.to) : monthIndex(last), latest);
  const start: number = Math.max(monthIndex(first), Math.min(from, end - MIN_MONTHS + 1));
  if (start > end) return [];

  const byYear: boolean = end - start + 1 > MAX_MONTHS;
  const keyLength: number = byYear ? 4 : 7;
  const sums = new Map<string, { income: number; expenses: number }>();
  if (byYear) {
    for (let year = Math.floor(start / 12); year <= Math.floor(end / 12); year += 1) {
      sums.set(String(year).padStart(4, '0'), { income: 0, expenses: 0 });
    }
  } else {
    for (let month = start; month <= end; month += 1) {
      sums.set(monthKey(month), { income: 0, expenses: 0 });
    }
  }
  for (const { booking_date: date, amount } of transactions) {
    const sum = sums.get(date.slice(0, keyLength));
    if (sum === undefined) continue;
    if (amount > 0) sum.income += amount;
    else sum.expenses -= amount;
  }

  return Array.from(sums.entries(), ([key, sum]): HistoryBucket => ({
    key,
    ...sum,
    inPeriod:
      (!range?.from || key >= range.from.slice(0, keyLength)) &&
      (!range?.to || key <= range.to.slice(0, keyLength)),
  }));
}
