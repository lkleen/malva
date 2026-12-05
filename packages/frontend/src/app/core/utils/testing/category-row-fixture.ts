import type { CategoryRow } from '@malva/shared/contracts/categories';

/** A fully populated category row; override only what a test cares about. */
export function categoryRow(overrides: Partial<CategoryRow> = {}): CategoryRow {
  return {
    id: 1,
    name: 'Category',
    number: null,
    pattern: null,
    is_regex: false,
    kind: null,
    parent_id: null,
    color: null,
    comment: null,
    account_id: null,
    account_category: null,
    skip_in_reports: false,
    ...overrides,
  };
}
