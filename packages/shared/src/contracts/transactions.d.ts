/**
 * One row of the `transactions` table exactly as `GET /api/transactions` serves it: the columns
 * under their DB names, unmodified.
 *
 * This type mirrors the table one-to-one — the API neither renames nor derives anything. The UI
 * never shows a column name, every visible label comes from the translations.
 *
 * Declared here once and imported by both packages; never re-declare it on either side.
 */
export interface TransactionRow {
  id: number;
  account_id: number;
  /** `YYYY-MM-DD`. */
  booking_date: string;
  /** `YYYY-MM-DD`. */
  value_date: string;
  amount: number;
  /** The account balance after this booking, as the bank reported it. */
  balance: number | null;
  counterparty_name: string | null;
  /** Served for category pattern matching and not displayed. */
  counterparty_name2: string | null;
  counterparty_account: string | null;
  counterparty_bank_code: string | null;
  /** The whole remittance text in one string. */
  purpose: string | null;
  booking_text: string | null;
  transaction_code: string | null;
  end_to_end_id: string | null;
  /** Served for category pattern matching and not displayed. */
  purpose_code: string | null;
  /** Served for category pattern matching and not displayed. */
  customer_reference: string | null;
  /** Served for category pattern matching and not displayed. */
  mandate_id: string | null;
  /** Served for category pattern matching and not displayed. */
  creditor_id: string | null;
  comment: string | null;
  /** The stored category (`categories.id`); shown as that category's path. */
  category_id: number | null;
  /** `true` while the bank reports the booking as not yet booked. */
  pending: boolean;
  /** The bank's own reference of the booking (`AcctSvcrRef`); served and not displayed. */
  bank_reference: string | null;
}

/** A `TransactionRow` column name — the DB column name. */
export type TransactionColumn = keyof TransactionRow;

/** Any single `TransactionRow` column value. */
export type TransactionValue = TransactionRow[TransactionColumn];

/**
 * Response of `GET /api/transactions`, columnar to keep the payload small: the column names once,
 * then each row as its values in `columns` order. Names and values are exactly those of
 * `TransactionRow`; only the transport shape differs.
 */
export interface TransactionsResponse {
  columns: TransactionColumn[];
  rows: TransactionValue[][];
}

/** The transaction fields the user may change; everything else comes from the bank. */
export type TransactionEditableFields = Pick<TransactionRow, 'comment' | 'category_id'>;

/** Body of `PATCH /api/transactions/:id`. `expected`: the values the edit started from. */
export interface TransactionUpdateRequest {
  readonly expected: TransactionEditableFields;
  readonly next: TransactionEditableFields;
}

/** One row of a bulk category assignment: its id and the values the page has for it. */
export interface TransactionAssignItem {
  readonly id: number;
  readonly expected: TransactionEditableFields;
}

/** Body of `POST /api/transactions/assign-category`. `comment` is never changed. */
export interface TransactionAssignRequest {
  readonly items: readonly TransactionAssignItem[];
  readonly category_id: number | null;
}

/** `409` body: the rows that no longer hold `expected` (or no longer exist). */
export interface TransactionAssignConflict {
  readonly error: 'conflict';
  readonly conflictIds: readonly number[];
}
