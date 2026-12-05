import type { TaxTagCode, TaxTagUpdate } from './tax-tags';

/**
 * One row of the `categories` table exactly as `GET /api/categories` serves it: the columns under
 * their DB names, unmodified.
 *
 * This type mirrors the table one-to-one — the API neither renames nor derives anything. The UI
 * never shows a column name, every visible label comes from the translations.
 *
 * Declared here once and imported by both packages; never re-declare it on either side.
 */
export interface CategoryRow {
  id: number;
  name: string;
  /** Self-reference forming the category tree; null if root. */
  parent_id: number | null;
  /** Optional number; the first key of the matching and report order (`number`, then `name`). */
  number: string | null;
  /** Pattern for automatic categorization (nullable). */
  pattern: string | null;
  /** `true` when `pattern` is a regular expression (full match); otherwise a comma-separated list. */
  is_regex: boolean;
  /** Which transactions the category takes: expenses, income, or `null` = any. */
  kind: CategoryKind | null;
  /** The category's own colour as `#rrggbb`; `null` = none. */
  color: string | null;
  comment: string | null;
  /** Limits the category to one account (nullable). */
  account_id: number | null;
  /** Limits the category to accounts of this account category (nullable). */
  account_category: string | null;
  /** The category, its descendants and their transactions are left out of reports. */
  skip_in_reports: boolean;
}

export type CategoryKind = 'expense' | 'income';

/** Every category column except the id: what `POST`/`PUT /api/categories` write. */
export type CategoryEditableFields = Omit<CategoryRow, 'id'>;

/**
 * Body of `POST /api/categories`; answered `201` with the created `CategoryRow` as stored. The
 * category and its tax tag (`null` = untagged) are stored together or not at all.
 */
export type CategoryCreateRequest = CategoryEditableFields & { readonly taxTag: TaxTagCode | null };

/**
 * Body of `PUT /api/categories/:id`. `expected`: the values the edit started from. The category
 * and its tax tag are saved together or not at all; either one changed elsewhere answers `409`.
 */
export interface CategoryUpdateRequest {
  readonly expected: CategoryEditableFields;
  readonly next: CategoryEditableFields;
  readonly taxTag: TaxTagUpdate;
}

/** `400` body of `PUT /api/categories/:id` when `next.parent_id` is the row or a descendant. */
export interface CategoryCycleError {
  readonly error: 'cycle';
}
