import type { CategoryRow } from '@malva/shared/contracts/categories';
import { transaction } from '../../features/transactions/testing/transaction-fixture';
import { categoryRow } from '../utils/testing/category-row-fixture';
import { type CategorySum, categorySums, withSubcategories } from './category-sums';

const LIVING: CategoryRow = categoryRow({ id: 1, name: 'Living', number: '2' });
const RENT: CategoryRow = categoryRow({ id: 2, name: 'Rent', parent_id: 1 });
const FOOD: CategoryRow = categoryRow({ id: 3, name: 'Food', number: '1' });
const UNUSED: CategoryRow = categoryRow({ id: 4, name: 'Unused' });
const CATEGORIES: CategoryRow[] = [LIVING, RENT, FOOD, UNUSED];

function sums(entries: readonly [amount: number, category: CategoryRow | null][]): unknown {
  const show = (sum: CategorySum): unknown => [
    sum.category?.name ?? null,
    sum.sum,
    sum.children.map(show),
  ];
  return categorySums({
    transactions: entries.map(([amount], index) => transaction({ id: index, amount })),
    assignment: new Map(entries.map(([, category], index) => [index, category])),
    categories: CATEGORIES,
  }).map(show);
}

describe('categorySums', () => {
  it('sums a category with its subcategories, ordered by number, without a category last', () => {
    expect(
      sums([
        [-5, null],
        [-10, LIVING],
        [-20, RENT],
        [-3, FOOD],
        [1, RENT],
      ]),
    ).toEqual([
      ['Food', -3, []],
      ['Living', -29, [['Rent', -19, []]]],
      [null, -5, []],
    ]);
  });

  it('keeps a parent that has no transactions itself, and leaves out what is unused', () => {
    expect(sums([[-20, RENT]])).toEqual([['Living', -20, [['Rent', -20, []]]]]);
    expect(sums([])).toEqual([]);
  });

  it('counts the transactions, those of the subcategories included', () => {
    const [living] = categorySums({
      transactions: [transaction({ id: 1 }), transaction({ id: 2 }), transaction({ id: 3 })],
      assignment: new Map([
        [1, LIVING],
        [2, RENT],
        [3, RENT],
      ]),
      categories: CATEGORIES,
    });
    expect([living.count, living.children[0].count]).toEqual([3, 2]);
  });

  it('throws for a transaction the assignment does not know', () => {
    expect(() =>
      categorySums({ transactions: [transaction()], assignment: new Map(), categories: [] }),
    ).toThrowError(/missing from the category assignment/);
  });
});

describe('withSubcategories', () => {
  it('collects every level below, in whatever order the rows come', () => {
    const deep: CategoryRow = categoryRow({ id: 9, parent_id: 2 });
    expect([...withSubcategories(1, [deep, ...CATEGORIES])].sort()).toEqual([1, 2, 9]);
    expect([...withSubcategories(3, CATEGORIES)]).toEqual([3]);
  });
});
