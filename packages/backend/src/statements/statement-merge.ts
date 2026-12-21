import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type { Db } from '../db/database';
import { insertRows } from '../db/insert-rows';
import { TRANSACTION_COLUMNS } from '../repositories/transaction';
import type { ParsedStatement, StatementEntry } from './statement';

/**
 * Stores a parsed statement in an account: booked entries not stored yet are inserted, pending
 * entries replace the account's stored pending rows, and the closing balance moves the account's
 * balance forward. Bank-imported columns of stored rows are never changed.
 */

/** The columns of a stored row the duplicate detection compares. */
export type StoredBooking = Pick<
  TransactionRow,
  'booking_date' | 'amount' | 'counterparty_account' | 'bank_reference' | 'pending'
>;

/** What `planMerge` decided for the booked entries of a statement. */
export interface MergePlan {
  /** Booked entries not stored yet, in document order. */
  readonly newEntries: readonly StatementEntry[];
  /** Booked entries already stored. */
  readonly duplicates: number;
}

/** The counts of one merge, as `StatementSummary` reports them. */
export interface MergeCounts {
  readonly entries: number;
  readonly new: number;
  readonly duplicates: number;
  readonly pending: number;
}

export interface MergeParams {
  readonly accountId: number;
  readonly statement: ParsedStatement;
}

/** A row as `mergeStatement` inserts it: everything but the generated `id`. */
type NewTransaction = Omit<TransactionRow, 'id'>;

const INSERT_COLUMNS: readonly (keyof NewTransaction)[] = TRANSACTION_COLUMNS.filter(
  (column: keyof TransactionRow): column is keyof NewTransaction => column !== 'id',
);

/** `amount` rounded to cents, so a stored `NUMERIC` and a parsed amount compare equal. */
function cents(amount: number): string {
  return (Math.round(amount * 100) / 100).toFixed(2);
}

/**
 * What identifies a booking without a bank reference: booking date, amount and the counterparty's
 * account (upper case, no whitespace; empty when there is none). The purpose text is left out on
 * purpose: Hibiscus and the CAMT export join it differently.
 */
export function bookingFingerprint(
  booking: Pick<StoredBooking, 'booking_date' | 'amount' | 'counterparty_account'>,
): string {
  const account: string = (booking.counterparty_account ?? '').replace(/\s/g, '').toUpperCase();
  return `${booking.booking_date}|${cents(booking.amount)}|${account}`;
}

/** Adds one to `key`'s count in `counts`. */
function increment(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/**
 * Decides which booked entries of `incoming` are new, against the account's `stored` rows of the
 * same period. Pending entries on either side are ignored (stored pending rows never match).
 *
 * 1. An entry whose bank reference equals a stored row's is a duplicate and uses up that row.
 * 2. The rest are matched by `bookingFingerprint` as a multiset: per fingerprint, as many entries
 *    as there are unused stored rows are duplicates (the first ones in document order), the rest
 *    are new. Two identical bookings on one day, stored once, arriving twice: one is new. Only
 *    pairs where at least one side has no bank reference match; two different references never.
 */
export function planMerge(
  stored: readonly StoredBooking[],
  incoming: readonly StatementEntry[],
): MergePlan {
  const storedBooked: StoredBooking[] = stored.filter(
    (row: StoredBooking): boolean => !row.pending,
  );

  // Step 1: by bank reference. Counted, since a reference could (wrongly) be stored twice.
  const storedReferences: Map<string, number> = new Map<string, number>();
  for (const row of storedBooked) {
    if (row.bank_reference !== null) increment(storedReferences, row.bank_reference);
  }
  const usedReferences: Map<string, number> = new Map<string, number>();
  let duplicates: number = 0;
  const unmatched: StatementEntry[] = [];
  for (const entry of incoming) {
    if (entry.pending) continue;
    const reference: string | null = entry.bank_reference;
    if (reference !== null) {
      const available: number =
        (storedReferences.get(reference) ?? 0) - (usedReferences.get(reference) ?? 0);
      if (available > 0) {
        increment(usedReferences, reference);
        duplicates += 1;
        continue;
      }
    }
    unmatched.push(entry);
  }

  // Step 2: by fingerprint, against the stored rows step 1 left unused. A pair where both sides
  // carry a (different) reference never matches: those are two different bookings.
  const storedWithReference: Map<string, number> = new Map<string, number>();
  const storedWithoutReference: Map<string, number> = new Map<string, number>();
  const toSkip: Map<string, number> = new Map<string, number>(usedReferences);
  for (const row of storedBooked) {
    const reference: string | null = row.bank_reference;
    if (reference === null) {
      increment(storedWithoutReference, bookingFingerprint(row));
      continue;
    }
    const skip: number = toSkip.get(reference) ?? 0;
    if (skip > 0) toSkip.set(reference, skip - 1);
    else increment(storedWithReference, bookingFingerprint(row));
  }
  const incomingWithReference: Map<string, number> = new Map<string, number>();
  const incomingWithoutReference: Map<string, number> = new Map<string, number>();
  for (const entry of unmatched) {
    const counts: Map<string, number> =
      entry.bank_reference === null ? incomingWithoutReference : incomingWithReference;
    increment(counts, bookingFingerprint(entry));
  }
  // Per fingerprint, how many entries of each side are duplicates: entries with a reference can
  // only match stored rows without one, so they take those first; entries without a reference
  // take the stored rows with a reference, then what is left. This pairs as many as possible.
  const budgetWithReference: Map<string, number> = new Map<string, number>();
  const budgetWithoutReference: Map<string, number> = new Map<string, number>();
  const fingerprints: Set<string> = new Set<string>([
    ...incomingWithReference.keys(),
    ...incomingWithoutReference.keys(),
  ]);
  for (const fingerprint of fingerprints) {
    const plain: number = storedWithoutReference.get(fingerprint) ?? 0;
    const matchedWithReference: number = Math.min(
      incomingWithReference.get(fingerprint) ?? 0,
      plain,
    );
    budgetWithReference.set(fingerprint, matchedWithReference);
    budgetWithoutReference.set(
      fingerprint,
      Math.min(
        incomingWithoutReference.get(fingerprint) ?? 0,
        (storedWithReference.get(fingerprint) ?? 0) + plain - matchedWithReference,
      ),
    );
  }
  const newEntries: StatementEntry[] = [];
  for (const entry of unmatched) {
    const fingerprint: string = bookingFingerprint(entry);
    const budget: Map<string, number> =
      entry.bank_reference === null ? budgetWithoutReference : budgetWithReference;
    const available: number = budget.get(fingerprint) ?? 0;
    if (available > 0) {
      budget.set(fingerprint, available - 1);
      duplicates += 1;
    } else {
      newEntries.push(entry);
    }
  }
  return { newEntries, duplicates };
}

/** The `YYYY-MM-DD` dates `[from, to]` the statement covers, widened to all its entries. */
function statementWindow(statement: ParsedStatement): { from: string; to: string } {
  const dates: string[] = statement.entries.map(
    (entry: StatementEntry): string => entry.booking_date,
  );
  const sorted: string[] = [statement.from, statement.to, ...dates].sort();
  const from: string | undefined = sorted[0];
  const to: string | undefined = sorted.at(-1);
  if (from === undefined || to === undefined) throw new Error('A statement has no period');
  return { from, to };
}

function toRow(entry: StatementEntry, accountId: number): NewTransaction {
  return { ...entry, account_id: accountId, comment: null, category_id: null };
}

/**
 * Merges `params.statement` into account `params.accountId` inside the open transaction `tx` and
 * returns the counts. The preview runs it in a transaction it rolls back.
 *
 * It locks `transactions` in `SHARE ROW EXCLUSIVE` mode (conflicts with itself and with every
 * write, not with reads) before reading the stored rows, so two concurrent imports serialise and the
 * second one sees the first one's rows: a booking is never inserted twice.
 *
 * The window read is the statement period widened to all its entries' booking dates. Pending
 * entries (or any `report`, which lists every pending booking of its period) replace the account's
 * stored pending rows in that window. The closing balance is stored unless the account holds a
 * balance of a later date.
 */
export async function mergeStatement(tx: Db, params: MergeParams): Promise<MergeCounts> {
  const { accountId, statement } = params;
  await tx.execute('LOCK TABLE transactions IN SHARE ROW EXCLUSIVE MODE');

  const booked: StatementEntry[] = statement.entries.filter(
    (entry: StatementEntry): boolean => !entry.pending,
  );
  const pending: StatementEntry[] = statement.entries.filter(
    (entry: StatementEntry): boolean => entry.pending,
  );
  const window: { from: string; to: string } = statementWindow(statement);

  const stored: StoredBooking[] = await tx.query<StoredBooking>(
    `SELECT booking_date, amount, counterparty_account, bank_reference, pending
     FROM transactions
     WHERE account_id = $1 AND booking_date BETWEEN $2 AND $3`,
    [accountId, window.from, window.to],
  );
  const plan: MergePlan = planMerge(stored, booked);

  await insertRows(tx, {
    table: 'transactions',
    columns: INSERT_COLUMNS,
    rows: plan.newEntries.map((entry: StatementEntry): NewTransaction => toRow(entry, accountId)),
  });
  if (pending.length > 0 || statement.kind === 'report') {
    await tx.execute(
      `DELETE FROM transactions
       WHERE account_id = $1 AND pending AND booking_date BETWEEN $2 AND $3`,
      [accountId, window.from, window.to],
    );
    await insertRows(tx, {
      table: 'transactions',
      columns: INSERT_COLUMNS,
      rows: pending.map((entry: StatementEntry): NewTransaction => toRow(entry, accountId)),
    });
  }
  if (statement.closingBalance !== null) {
    await tx.execute(
      `UPDATE accounts SET balance = $1, balance_date = $2
       WHERE id = $3 AND (balance_date IS NULL OR balance_date <= $2)`,
      [statement.closingBalance.amount, statement.closingBalance.date, accountId],
    );
  }

  return {
    entries: booked.length,
    new: plan.newEntries.length,
    duplicates: plan.duplicates,
    pending: pending.length,
  };
}
