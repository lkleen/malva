import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { type TreeBranch, buildTree } from '../utils/build-tree';

/** A category with the sum of its transactions, those of its subcategories included. */
export interface CategorySum {
  /** `null` for the transactions without a category. */
  readonly category: CategoryRow | null;
  readonly sum: number;
  readonly children: readonly CategorySum[];
}

export interface CategorySumsInput {
  readonly transactions: readonly TransactionRow[];
  /** Every transaction id → its category, or null when unassigned (see `assignCategories`). */
  readonly assignment: ReadonlyMap<number, CategoryRow | null>;
  readonly categories: readonly CategoryRow[];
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
  const own = new Map<number, number>();
  let unassigned: number | null = null;
  for (const transaction of input.transactions) {
    const category: CategoryRow | null | undefined = input.assignment.get(transaction.id);
    if (category === undefined) {
      throw new Error(`transaction ${transaction.id} is missing from the category assignment`);
    }
    if (category === null) unassigned = (unassigned ?? 0) + transaction.amount;
    else own.set(category.id, (own.get(category.id) ?? 0) + transaction.amount);
  }

  const toSum = (branch: TreeBranch<CategoryRow>): CategorySum | null => {
    const children: CategorySum[] = toSums(branch.children);
    const direct: number | undefined = own.get(branch.row.id);
    if (direct === undefined && children.length === 0) return null;
    return {
      category: branch.row,
      sum: children.reduce((sum: number, child: CategorySum) => sum + child.sum, direct ?? 0),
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
  return unassigned === null
    ? roots
    : [...roots, { category: null, sum: unassigned, children: [] }];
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
