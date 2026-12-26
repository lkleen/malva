import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { type TreeBranch, buildTree } from '../utils/build-tree';

/** A category with the sum of its transactions, those of its subcategories included. */
export interface CategorySum {
  /** `null` for the transactions without a category. */
  readonly category: CategoryRow | null;
  readonly sum: number;
  /** How many transactions that are. */
  readonly count: number;
  readonly children: readonly CategorySum[];
}

export interface CategorySumsInput {
  readonly transactions: readonly TransactionRow[];
  /** Every transaction id → its category, or null when unassigned (see `assignCategories`). */
  readonly assignment: ReadonlyMap<number, CategoryRow | null>;
  readonly categories: readonly CategoryRow[];
}

interface OwnTransactions {
  readonly sum: number;
  readonly count: number;
}

const NOTHING: OwnTransactions = { sum: 0, count: 0 };

function plus(own: OwnTransactions, transaction: TransactionRow): OwnTransactions {
  return { sum: own.sum + transaction.amount, count: own.count + 1 };
}

function compareCategories(a: CategoryRow, b: CategoryRow): number {
  const text = (x: string, y: string): number =>
    x.localeCompare(y, undefined, { sensitivity: 'accent' });
  return text(a.number ?? '', b.number ?? '') || text(a.name, b.name) || a.id - b.id;
}

/**
 * The categories that have transactions, as a tree in the order of the category report: by number,
 * then name, and what has no category last. Unlike the report it keeps categories that are skipped
 * in reports: they can be looked at, too.
 */
export function categorySums(input: CategorySumsInput): readonly CategorySum[] {
  const own = new Map<number, OwnTransactions>();
  let unassigned: OwnTransactions = NOTHING;
  for (const transaction of input.transactions) {
    const category: CategoryRow | null | undefined = input.assignment.get(transaction.id);
    if (category === undefined) {
      throw new Error(`transaction ${transaction.id} is missing from the category assignment`);
    }
    if (category === null) unassigned = plus(unassigned, transaction);
    else own.set(category.id, plus(own.get(category.id) ?? NOTHING, transaction));
  }

  const toSum = (branch: TreeBranch<CategoryRow>): CategorySum | null => {
    const children: CategorySum[] = toSums(branch.children);
    const direct: OwnTransactions = own.get(branch.row.id) ?? NOTHING;
    if (direct.count === 0 && children.length === 0) return null;
    return {
      category: branch.row,
      sum: children.reduce((sum: number, child: CategorySum) => sum + child.sum, direct.sum),
      count: children.reduce(
        (count: number, child: CategorySum) => count + child.count,
        direct.count,
      ),
      children,
    };
  };
  const toSums = (branches: readonly TreeBranch<CategoryRow>[]): CategorySum[] =>
    [...branches]
      .sort((a, b): number => compareCategories(a.row, b.row))
      .map(toSum)
      .filter((sum: CategorySum | null): sum is CategorySum => sum !== null);

  const roots: CategorySum[] = toSums(
    buildTree(input.categories, {
      getId: (category: CategoryRow) => category.id,
      getParentId: (category: CategoryRow) => category.parent_id,
    }),
  );
  return unassigned.count === 0
    ? roots
    : [...roots, { category: null, ...unassigned, children: [] }];
}

/** The ids of a category and everything below it. */
export function withSubcategories(
  id: number,
  categories: readonly CategoryRow[],
): ReadonlySet<number> {
  const ids = new Set<number>([id]);
  // Every pass adds one more level; it ends when nothing new was found, so also on a cycle.
  for (let size = 0; size !== ids.size;) {
    size = ids.size;
    for (const category of categories) {
      if (category.parent_id !== null && ids.has(category.parent_id)) ids.add(category.id);
    }
  }
  return ids;
}
