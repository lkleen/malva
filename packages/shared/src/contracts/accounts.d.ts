/**
 * One row of the `accounts` table exactly as `GET /api/accounts` serves it: the columns under
 * their DB names, unmodified. `holder_name` is the account holder (the same on every account of a
 * person); the account's own label is `label`.
 *
 * This type mirrors the table one-to-one — the API neither renames nor derives anything. The UI
 * never shows a column name, every visible label comes from the translations.
 *
 * Declared here once and imported by both packages; never re-declare it on either side.
 */
export interface AccountRow {
  id: number;
  holder_name: string;
  label: string | null;
  account_number: string;
  iban: string | null;
  bic: string | null;
  /** ISO 4217 code, e.g. `EUR`. */
  currency: string;
  balance: number | null;
  /** `YYYY-MM-DD`, the date `balance` was reported for. */
  balance_date: string | null;
  /** Free-text account category; a category can be limited to accounts of one category. */
  category: string | null;
  /**
   * What kind of account this is, chosen by the user; `null` = not chosen yet. Malva may suggest
   * one (banks often report no usable type), but only the user sets it.
   */
  type: AccountType | null;
}

/** The kinds of account the user can choose from. */
export type AccountType = 'checking' | 'savings' | 'credit_card' | 'securities' | 'loan' | 'other';

/**
 * Body of `PUT /api/accounts/:id/type`: the type the client last saw and the one to store. The
 * write only happens while the account still holds `expected`, otherwise it answers `409`.
 */
export interface AccountTypeUpdateRequest {
  readonly expected: AccountType | null;
  readonly next: AccountType | null;
}
