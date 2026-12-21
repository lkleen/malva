import type {
  CategoryCreateRequest,
  CategoryEditableFields,
  CategoryRow,
  CategoryUpdateRequest,
} from '@malva/shared/contracts/categories';
import { getDb } from '../db/database';
import type { Db } from '../db/database';
import { createsCycle } from '../categories/category-tree';
import { translatePostgresError } from './pg-errors';
import { applyTaxTagUpdate } from './tax-tag';

/** The selected `categories` columns, in response order. */
export const CATEGORY_COLUMNS: (keyof CategoryRow)[] = [
  'id',
  'name',
  'parent_id',
  'number',
  'pattern',
  'is_regex',
  'kind',
  'color',
  'comment',
  'account_id',
  'account_category',
  'skip_in_reports',
];

/** The writable columns: every column except `id`. */
export const CATEGORY_EDITABLE_COLUMNS: (keyof CategoryEditableFields)[] = CATEGORY_COLUMNS.filter(
  (column: keyof CategoryRow): column is keyof CategoryEditableFields => column !== 'id',
);

export type CategoryUpdateResult = 'updated' | 'not-found' | 'conflict' | 'cycle';

/**
 * The `categories` table with the app's tax tags. An unknown `parent_id`, `account_id` or tax
 * section throws `MissingReferenceError` (`parent`, `account`, `tax-section`).
 */
export interface CategoryRepository {
  /** Every row as stored, ordered by `number`, `name`, then `id`. */
  list(): Promise<CategoryRow[]>;
  /** The row and its tax tag in one transaction; returns it as stored. */
  create(fields: CategoryCreateRequest): Promise<CategoryRow>;
  /** Guarded by `expected` and the tax tag's `expected`; rejects cycles. */
  update(id: number, request: CategoryUpdateRequest): Promise<CategoryUpdateResult>;
}

interface CategoryParent {
  id: number;
  parent_id: number | null;
}

export class PostgresCategoryRepository implements CategoryRepository {
  /**
   * Every row of `categories` exactly as stored. Rows are served unmodified; building the
   * parent/child tree is a frontend concern.
   */
  async list(): Promise<CategoryRow[]> {
    const db: Db = getDb();
    const rows: CategoryRow[] = await db.query<CategoryRow>(
      `SELECT ${CATEGORY_COLUMNS.join(', ')}
       FROM categories
       ORDER BY number NULLS LAST, name, id`,
    );
    return rows;
  }

  /**
   * Inserts a row and, when `taxTag` is set, its tax tag, in one DB transaction; returns the row
   * as stored. An unknown `parent_id` / `account_id` / tax section throws `MissingReferenceError`
   * after the rollback.
   */
  async create(fields: CategoryCreateRequest): Promise<CategoryRow> {
    const db: Db = getDb();

    return await db.transaction(async (tx: Db) => {
      try {
        // Build placeholders for the insert
        const placeholders: string = CATEGORY_EDITABLE_COLUMNS.map((_, i) => `$${i + 1}`).join(
          ', ',
        );
        const values: (string | number | boolean | null)[] = CATEGORY_EDITABLE_COLUMNS.map(
          (column: keyof CategoryEditableFields) => fields[column],
        );

        const result: { id: number }[] = await tx.query<{ id: number }>(
          `INSERT INTO categories (${CATEGORY_EDITABLE_COLUMNS.join(', ')})
           VALUES (${placeholders})
           RETURNING id`,
          values,
        );

        const insertedId: number = result[0]?.id;
        if (insertedId === undefined) {
          throw new Error('Category insert did not return an id');
        }

        if (fields.taxTag !== null) {
          const tagged: boolean = await applyTaxTagUpdate(tx, {
            categoryId: insertedId,
            update: { expected: null, next: fields.taxTag },
          });
          if (!tagged) {
            throw new Error(`New category ${insertedId} already has a tax tag`);
          }
        }

        const rows: CategoryRow[] = await tx.query<CategoryRow>(
          `SELECT ${CATEGORY_COLUMNS.join(', ')} FROM categories WHERE id = $1`,
          [insertedId],
        );

        const created: CategoryRow = rows[0];
        if (!created) {
          throw new Error(`Created category ${insertedId} could not be read back`);
        }

        return created;
      } catch (error: unknown) {
        throw translatePostgresError(error);
      }
    });
  }

  /**
   * Updates one row if it still holds `request.expected` and its tax tag `request.taxTag.expected`,
   * in one DB transaction (a tag mismatch is a `conflict` like a row mismatch). The tree is read
   * with `FOR UPDATE` so a concurrent re-parenting cannot slip a cycle in between check and write.
   * An unknown `parent_id` / `account_id` / tax section throws `MissingReferenceError` after the
   * rollback.
   */
  async update(id: number, request: CategoryUpdateRequest): Promise<CategoryUpdateResult> {
    const { expected, next } = request;
    const db: Db = getDb();

    return await db.transaction(async (tx: Db) => {
      try {
        // Lock the category tree for update
        const tree: CategoryParent[] = await tx.query<CategoryParent>(
          'SELECT id, parent_id FROM categories FOR UPDATE',
        );

        const parents: Map<number, number | null> = new Map<number, number | null>(
          tree.map((row: CategoryParent): [number, number | null] => [row.id, row.parent_id]),
        );

        if (!parents.has(id)) {
          return 'not-found';
        }

        if (createsCycle(id, next.parent_id, parents)) {
          return 'cycle';
        }

        // Check the tax tag guard
        const tagGuarded: boolean = await applyTaxTagUpdate(tx, {
          categoryId: id,
          update: request.taxTag,
        });
        if (!tagGuarded) {
          return 'conflict';
        }

        // Build the WHERE clause for all expected values using IS NOT DISTINCT FROM
        const setClause: string = CATEGORY_EDITABLE_COLUMNS.map(
          (col, i) => `${col} = $${i + 1}`,
        ).join(', ');
        const whereClause: string = CATEGORY_EDITABLE_COLUMNS.map(
          (col, i) => `${col} IS NOT DISTINCT FROM $${CATEGORY_EDITABLE_COLUMNS.length + i + 2}`,
        ).join(' AND ');

        const nextValues: (string | number | boolean | null)[] = CATEGORY_EDITABLE_COLUMNS.map(
          (column: keyof CategoryEditableFields) => next[column],
        );
        const expectedValues: (string | number | boolean | null)[] = CATEGORY_EDITABLE_COLUMNS.map(
          (column: keyof CategoryEditableFields) => expected[column],
        );

        const affected: number = await tx.execute(
          `UPDATE categories
           SET ${setClause}
           WHERE id = $${CATEGORY_EDITABLE_COLUMNS.length + 1}
             AND ${whereClause}`,
          [...nextValues, id, ...expectedValues],
        );

        if (affected === 1) return 'updated';
        if (affected !== 0) {
          throw new Error(`Updating category ${id} affected ${affected} rows`);
        }

        // Guard failed: could be not-found or conflict
        const stillExists: { id: number }[] = await tx.query<{ id: number }>(
          'SELECT id FROM categories WHERE id = $1',
          [id],
        );
        return stillExists.length === 0 ? 'not-found' : 'conflict';
      } catch (error: unknown) {
        throw translatePostgresError(error);
      }
    });
  }
}
