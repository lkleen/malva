import type { ExportDepth } from './export.model';

/**
 * `depth` within what the view offers: a level deeper than the report goes becomes its deepest
 * level ("every transaction" when the report has no categories at all).
 */
export function clampDepth(depth: ExportDepth, maxDepth: number | null): ExportDepth {
  if (depth === 'all' || maxDepth === null || depth <= maxDepth) return depth;
  return maxDepth >= 1 ? maxDepth : 'all';
}
