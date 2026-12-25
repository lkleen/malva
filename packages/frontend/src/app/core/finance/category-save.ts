import type { CategoryEditableFields, CategoryRow } from '@malva/shared/contracts/categories';
import type { TaxTagCode, TaxTagUpdate } from '@malva/shared/contracts/tax-tags';

/** A save from the category dialog: a new category, or an edit of a stored one. */
export type CategorySave =
  | {
      readonly kind: 'create';
      readonly fields: CategoryEditableFields;
      readonly taxTag: TaxTagCode | null;
    }
  | {
      readonly kind: 'update';
      readonly category: CategoryRow;
      readonly next: CategoryEditableFields;
      readonly taxTag: TaxTagUpdate;
    };

/** A category without its id; listed field by field, so a new column fails to compile here. */
export function editableFieldsOf(category: CategoryRow): CategoryEditableFields {
  return {
    name: category.name,
    number: category.number,
    pattern: category.pattern,
    is_regex: category.is_regex,
    kind: category.kind,
    parent_id: category.parent_id,
    color: category.color,
    comment: category.comment,
    account_id: category.account_id,
    account_category: category.account_category,
    skip_in_reports: category.skip_in_reports,
  };
}
