import type { CategoryRow } from '@malva/shared/contracts/categories';

/**
 * The colour each category is shown in, keyed by category id: its own (`#rrggbb`), else that of the
 * nearest ancestor with one. A category without either has no entry.
 */
export function categoryColors(categories: readonly CategoryRow[]): ReadonlyMap<number, string> {
  const byId: ReadonlyMap<number, CategoryRow> = new Map(
    categories.map((category: CategoryRow): [number, CategoryRow] => [category.id, category]),
  );
  const colors = new Map<number, string>();
  for (const category of categories) {
    const seen = new Set<number>();
    let current: CategoryRow | undefined = category;
    while (current !== undefined && current.color === null) {
      if (seen.has(current.id)) throw new Error(`category ${current.id} is its own ancestor`);
      seen.add(current.id);
      current = current.parent_id === null ? undefined : byId.get(current.parent_id);
    }
    if (current !== undefined && current.color !== null) colors.set(category.id, current.color);
  }
  return colors;
}
