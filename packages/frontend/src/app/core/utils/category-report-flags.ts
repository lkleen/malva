import type { CategoryRow } from '@malva/shared/contracts/categories';

/**
 * Returns true when the category has the "skip in reports" flag set.
 */
export function skipsReports(category: CategoryRow): boolean {
  return category.skip_in_reports;
}

/**
 * Returns true when the category or any of its ancestors has the "skip in reports" flag set.
 * Throws when a cycle is detected (a category that is its own ancestor).
 */
export function isSkippedInReports(
  category: CategoryRow,
  categoriesById: ReadonlyMap<number, CategoryRow>,
): boolean {
  const skipped: Map<number, boolean> = new Map<number, boolean>();

  const check = (cat: CategoryRow, seen: ReadonlySet<number> = new Set()): boolean => {
    const known: boolean | undefined = skipped.get(cat.id);
    if (known !== undefined) return known;
    if (seen.has(cat.id)) throw new Error(`category ${cat.id} is its own ancestor`);
    const parent: CategoryRow | undefined =
      cat.parent_id === null ? undefined : categoriesById.get(cat.parent_id);
    const result: boolean =
      skipsReports(cat) || (parent !== undefined && check(parent, new Set(seen).add(cat.id)));
    skipped.set(cat.id, result);
    return result;
  };

  return check(category);
}
