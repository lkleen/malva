import type { CategoryEditableFields, CategoryKind } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';

/**
 * A new category's starting values, prefilled from a transaction: its recipient name becomes the
 * name and the escaped pattern, and its sign picks expense or income. Everything else stays empty.
 * A non-regex pattern splits on unescaped commas, so each comma is escaped.
 */
export function categoryDraftFrom(transaction: TransactionRow): CategoryEditableFields {
  const name: string = (transaction.counterparty_name ?? '').trim();
  return {
    name,
    number: null,
    pattern: name === '' ? null : name.replaceAll(',', '\\,'),
    is_regex: false,
    kind: kindFor(transaction.amount),
    parent_id: null,
    color: null,
    comment: null,
    account_id: null,
    account_category: null,
    skip_in_reports: false,
  };
}

/** Negative amounts are expenses, positive ones income; zero matches any type. */
function kindFor(amount: number): CategoryKind | null {
  if (amount < 0) return 'expense';
  if (amount > 0) return 'income';
  return null;
}
