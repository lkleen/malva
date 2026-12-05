import type { CategoryRow } from '@malva/shared/contracts/categories';

/**
 * Convert a category color to a CSS color value.
 *
 * Colors are stored as `#rrggbb` hex strings (or null when no color is set).
 *
 * @param row - A category row (or a partial with just `color`)
 * @returns The CSS color string as `#rrggbb`, or null if the color is not set
 */
export function toCssColor(row: Pick<CategoryRow, 'color'>): string | null {
  return row.color;
}
