import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { account, transaction } from '../../features/transactions/testing/transaction-fixture';
import {
  assignCategories,
  compileCategory,
  matchesCategory,
  type CategoryAssignment,
  type CompiledCategory,
} from './category-matching';
import { categoryRow } from './testing/category-row-fixture';

function run(
  transactions: TransactionRow[],
  categories: CategoryRow[],
  accounts: AccountRow[] = [account({ id: 1, category: 'Giro' })],
): CategoryAssignment {
  return assignCategories({
    transactions,
    categories,
    accountsById: new Map(accounts.map((a: AccountRow): [number, AccountRow] => [a.id, a])),
  });
}

function assignedId(result: CategoryAssignment, transactionId: number): number | null {
  const category: CategoryRow | null | undefined = result.byTransactionId.get(transactionId);
  if (category === undefined) throw new Error('transaction not in result');
  return category?.id ?? null;
}

describe('assignCategories', () => {
  it('lets a stored category_id win over patterns', () => {
    const result: CategoryAssignment = run(
      [transaction({ purpose: 'rewe', category_id: 2 })],
      [
        categoryRow({ id: 1, name: 'A', pattern: 'rewe' }),
        categoryRow({ id: 2, name: 'B', pattern: 'x' }),
      ],
    );
    expect(assignedId(result, 1)).toBe(2);
  });

  it('treats an unknown stored id as unassigned without matching', () => {
    const result: CategoryAssignment = run(
      [transaction({ purpose: 'rewe', category_id: 99 })],
      [categoryRow({ id: 1, pattern: 'rewe' })],
    );
    expect(assignedId(result, 1)).toBeNull();
  });

  it('respects the category kind against the sign, and accepts both for amount 0', () => {
    const categories: CategoryRow[] = [
      categoryRow({ id: 1, name: 'income', pattern: 'x', kind: 'income' }),
      categoryRow({ id: 2, name: 'expense', pattern: 'x', kind: 'expense' }),
      categoryRow({ id: 3, name: 'zany', pattern: 'x', kind: null }),
      categoryRow({ id: 4, name: 'znull', pattern: 'x', kind: null }),
    ];
    const result: CategoryAssignment = run(
      [
        transaction({ id: 1, purpose: 'x', amount: 5 }),
        transaction({ id: 2, purpose: 'x', amount: -5 }),
        transaction({ id: 3, purpose: 'x', amount: 0 }),
      ],
      categories,
    );
    expect(assignedId(result, 1)).toBe(1);
    expect(assignedId(result, 2)).toBe(2);
    expect(assignedId(result, 3)).toBe(2);
    const anyOnly: CategoryAssignment = run(
      [transaction({ id: 1, purpose: 'x', amount: 5 })],
      categories.slice(2),
    );
    expect(assignedId(anyOnly, 1)).toBe(3);
  });

  it('restricts by account_id', () => {
    const result: CategoryAssignment = run(
      [transaction({ purpose: 'x', account_id: 1 })],
      [
        categoryRow({ id: 1, name: 'A', pattern: 'x', account_id: 2 }),
        categoryRow({ id: 2, name: 'B', pattern: 'x', account_id: 1 }),
      ],
    );
    expect(assignedId(result, 1)).toBe(2);
  });

  it('restricts by account_category when non-empty', () => {
    const result: CategoryAssignment = run(
      [transaction({ purpose: 'x' })],
      [
        categoryRow({ id: 1, name: 'A', pattern: 'x', account_category: 'Other' }),
        categoryRow({ id: 2, name: 'B', pattern: 'x', account_category: '' }),
      ],
    );
    expect(assignedId(result, 1)).toBe(2);
    const match: CategoryAssignment = run(
      [transaction({ purpose: 'x' })],
      [categoryRow({ id: 1, pattern: 'x', account_category: 'Giro' })],
    );
    expect(assignedId(match, 1)).toBe(1);
  });

  it('throws when the transaction account is not loaded', () => {
    expect(() => run([transaction({ account_id: 7 })], [categoryRow()], [])).toThrow();
  });

  it('splits terms on unescaped commas only', () => {
    const categories: CategoryRow[] = [categoryRow({ id: 1, pattern: 'foo, bar\\,baz' })];
    const result: CategoryAssignment = run(
      [
        transaction({ id: 1, purpose: 'a BAR b' }),
        transaction({ id: 2, purpose: 'bar,baz' }),
        transaction({ id: 3, purpose: 'baz' }),
      ],
      categories,
    );
    expect(assignedId(result, 1)).toBeNull();
    expect(assignedId(result, 2)).toBe(1);
    expect(assignedId(result, 3)).toBeNull();
  });

  it('never matches a blank pattern', () => {
    const result: CategoryAssignment = run(
      [transaction({ purpose: 'x' })],
      [categoryRow({ id: 1, pattern: '  ' }), categoryRow({ id: 2, pattern: null })],
    );
    expect(assignedId(result, 1)).toBeNull();
  });

  it('strips whitespace from purpose and counterparty names and from terms', () => {
    const result: CategoryAssignment = run(
      [
        transaction({ id: 1, purpose: ' Bahn Card\n' }),
        transaction({ id: 2, counterparty_name: 'Deutsche  Bahn' }),
      ],
      [categoryRow({ id: 1, pattern: 'bahn card, deutsche bahn' })],
    );
    expect(assignedId(result, 1)).toBe(1);
    expect(assignedId(result, 2)).toBe(1);
  });

  it('matches regex as a case-insensitive full match', () => {
    const categories: CategoryRow[] = [categoryRow({ id: 1, pattern: 'rew.', is_regex: true })];
    const result: CategoryAssignment = run(
      [
        transaction({ id: 1, counterparty_name: 'REWE' }),
        transaction({ id: 2, counterparty_name: 'REWE Markt' }),
      ],
      categories,
    );
    expect(assignedId(result, 1)).toBe(1);
    expect(assignedId(result, 2)).toBeNull();
  });

  it('tests regex against the space-joined combination as well', () => {
    const result: CategoryAssignment = run(
      [transaction({ counterparty_name: 'Foo', counterparty_name2: 'Bar' })],
      [categoryRow({ id: 1, pattern: 'foo bar.*', is_regex: true })],
    );
    expect(assignedId(result, 1)).toBe(1);
  });

  it('reports an invalid regex and never matches it', () => {
    const bad: CategoryRow = categoryRow({ id: 1, pattern: '(', is_regex: true });
    const result: CategoryAssignment = run([transaction({ purpose: '(' })], [bad]);
    expect(result.invalidPatterns).toEqual([bad]);
    expect(assignedId(result, 1)).toBeNull();
  });

  it('orders candidates by number then name, case-insensitively, first match wins', () => {
    const result: CategoryAssignment = run(
      [transaction({ purpose: 'x' })],
      [
        categoryRow({ id: 1, name: 'b', number: null, pattern: 'x' }),
        categoryRow({ id: 2, name: 'A', number: null, pattern: 'x' }),
        categoryRow({ id: 3, name: 'Z', number: '1', pattern: 'x' }),
      ],
    );
    expect(assignedId(result, 1)).toBe(2);
  });

  it('matches the transaction id exactly in the non-regex path', () => {
    const result: CategoryAssignment = run(
      [transaction({ id: 42 }), transaction({ id: 4 })],
      [categoryRow({ id: 1, pattern: '42' })],
    );
    expect(assignedId(result, 42)).toBe(1);
    expect(assignedId(result, 4)).toBeNull();
  });
});

function compiled(category: CategoryRow): CompiledCategory {
  const result: ReturnType<typeof compileCategory> = compileCategory(category);
  if ('invalid' in result) throw new Error('category did not compile');
  return result;
}

describe('compileCategory', () => {
  it('flags a regex that does not compile', () => {
    const category: CategoryRow = categoryRow({ id: 1, pattern: '(', is_regex: true });
    expect(compileCategory(category)).toEqual({ invalid: true, category });
  });

  it('compiles a valid regex and non-regex terms', () => {
    expect(compiled(categoryRow({ id: 1, pattern: 'a.*', is_regex: true })).regex).not.toBeNull();
    expect(compiled(categoryRow({ id: 1, pattern: 'Foo, bar', is_regex: false })).terms).toEqual([
      'foo',
      'bar',
    ]);
  });
});

describe('matchesCategory', () => {
  const giro: AccountRow = account({ id: 1, category: 'Giro' });

  it('respects the category kind', () => {
    const income: CompiledCategory = compiled(
      categoryRow({ id: 1, pattern: 'rewe', kind: 'income' }),
    );
    expect(matchesCategory(income, transaction({ purpose: 'rewe', amount: -5 }), giro)).toBe(false);
    expect(matchesCategory(income, transaction({ purpose: 'rewe', amount: 5 }), giro)).toBe(true);
  });

  it('respects the account scope', () => {
    const scoped: CompiledCategory = compiled(
      categoryRow({ id: 1, pattern: 'rewe', account_id: 2 }),
    );
    expect(matchesCategory(scoped, transaction({ purpose: 'rewe', account_id: 1 }), giro)).toBe(
      false,
    );
    const byKind: CompiledCategory = compiled(
      categoryRow({ id: 1, pattern: 'rewe', account_category: 'Tagesgeld' }),
    );
    expect(matchesCategory(byKind, transaction({ purpose: 'rewe' }), giro)).toBe(false);
  });

  it('matches non-regex terms as substrings, case-insensitively', () => {
    const c: CompiledCategory = compiled(categoryRow({ id: 1, pattern: 'xyz, REWE' }));
    expect(matchesCategory(c, transaction({ purpose: 'Einkauf Rewe Markt' }), giro)).toBe(true);
    expect(matchesCategory(c, transaction({ purpose: 'Aldi' }), giro)).toBe(false);
  });

  it('matches a regex against the whole value', () => {
    const c: CompiledCategory = compiled(categoryRow({ id: 1, pattern: 'rewe', is_regex: true }));
    expect(matchesCategory(c, transaction({ purpose: 'rewe' }), giro)).toBe(true);
    expect(matchesCategory(c, transaction({ purpose: 'rewe markt' }), giro)).toBe(false);
  });

  it('never matches an empty pattern', () => {
    const c: CompiledCategory = compiled(categoryRow({ id: 1, pattern: '  ' }));
    expect(matchesCategory(c, transaction({ purpose: 'anything' }), giro)).toBe(false);
  });
});
