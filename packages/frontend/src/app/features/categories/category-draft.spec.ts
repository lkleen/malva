import type { CategoryEditableFields } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { transaction } from '../transactions/testing/transaction-fixture';
import { categoryDraftFrom } from './category-draft';

describe('categoryDraftFrom', () => {
  it('takes the trimmed recipient name as name and pattern', () => {
    const row: TransactionRow = transaction({ counterparty_name: '  Rewe Markt  ' });

    const draft: CategoryEditableFields = categoryDraftFrom(row);

    expect(draft.name).toBe('Rewe Markt');
    expect(draft.pattern).toBe('Rewe Markt');
    expect(draft.is_regex).toBe(false);
  });

  it('escapes every comma in the pattern but not in the name', () => {
    const draft: CategoryEditableFields = categoryDraftFrom(
      transaction({ counterparty_name: 'Müller, Hans, GmbH' }),
    );

    expect(draft.name).toBe('Müller, Hans, GmbH');
    expect(draft.pattern).toBe('Müller\\, Hans\\, GmbH');
  });

  it('leaves name and pattern empty when the recipient is null or blank', () => {
    for (const counterparty_name of [null, '', '   ']) {
      const draft: CategoryEditableFields = categoryDraftFrom(transaction({ counterparty_name }));

      expect(draft.name).toBe('');
      expect(draft.pattern).toBeNull();
    }
  });

  it('maps the sign of the amount to expense, income or any', () => {
    expect(categoryDraftFrom(transaction({ amount: -12.5 })).kind).toBe('expense');
    expect(categoryDraftFrom(transaction({ amount: 2000 })).kind).toBe('income');
    expect(categoryDraftFrom(transaction({ amount: 0 })).kind).toBeNull();
  });

  it('leaves every other field empty', () => {
    const draft: CategoryEditableFields = categoryDraftFrom(
      transaction({ counterparty_name: 'Rewe', comment: 'weekly', account_id: 4 }),
    );

    expect(draft).toEqual({
      name: 'Rewe',
      number: null,
      pattern: 'Rewe',
      is_regex: false,
      kind: 'expense',
      parent_id: null,
      color: null,
      comment: null,
      account_id: null,
      account_category: null,
      skip_in_reports: false,
    });
  });
});
