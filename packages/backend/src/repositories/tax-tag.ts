import type { TaxTag, TaxTagCode, TaxTagUpdate } from '@malva/shared/contracts/tax-tags';
import type { Db } from '../db/database';
import { getDb } from '../db/database';
import type { PostgresErrorFields } from './pg-errors';

/** Parameters of `applyTaxTagUpdate`. */
export interface TaxTagUpdateParams {
  readonly categoryId: number;
  readonly update: TaxTagUpdate;
}

/**
 * The public part of the category tax tags (`category_tax_tags`). Tags are written only through
 * `CategoryRepository`; `applyTaxTagUpdate` is a Postgres internal.
 */
export interface TaxTagRepository {
  /** Every tagged category, ordered by category id. */
  list(): Promise<TaxTag[]>;
}

/** Runs the INSERT / UPDATE / DELETE that turns `expected` into `next`; they differ. */
async function writeChange(tx: Db, params: TaxTagUpdateParams): Promise<void> {
  const { categoryId, update } = params;
  let affected: number;

  if (update.expected === null) {
    // Insert a new tag
    affected = await tx.execute(
      'INSERT INTO category_tax_tags (category_id, code, updated_at) VALUES ($1, $2, now())',
      [categoryId, update.next],
    );
  } else if (update.next === null) {
    // Delete the tag
    affected = await tx.execute(
      'DELETE FROM category_tax_tags WHERE category_id = $1 AND code = $2',
      [categoryId, update.expected],
    );
  } else {
    // Update the code
    affected = await tx.execute(
      'UPDATE category_tax_tags SET code = $1, updated_at = now() WHERE category_id = $2 AND code = $3',
      [update.next, categoryId, update.expected],
    );
  }

  if (affected !== 1) {
    throw new Error(`Changing the tax tag of category ${categoryId} affected ${affected} rows`);
  }
}

/**
 * Changes one category's tag inside the caller's transaction, guarded by `update.expected`
 * (null = untagged). The stored tag is read with `FOR UPDATE` and compared, so `expected === next`
 * is verified too; writes happen only when the two differ. Returns whether the stored tag matched
 * `expected`. An unknown section code throws a Postgres foreign key error, which
 * `PostgresCategoryRepository` translates.
 */
export async function applyTaxTagUpdate(tx: Db, params: TaxTagUpdateParams): Promise<boolean> {
  const { categoryId, update } = params;

  const rows: { category_id: number; code: TaxTagCode }[] = await tx.query<{
    category_id: number;
    code: TaxTagCode;
  }>('SELECT category_id, code FROM category_tax_tags WHERE category_id = $1 FOR UPDATE', [
    categoryId,
  ]);

  const stored: TaxTagCode | null = rows[0]?.code ?? null;
  if (stored !== update.expected) return false;
  if (update.expected === update.next) return true;

  try {
    await writeChange(tx, params);
  } catch (error: unknown) {
    // Another transaction tagged the category between our read and write: a conflict (unique violation).
    const pgError: Pick<PostgresErrorFields, 'code'> = error as PostgresErrorFields;
    if (pgError.code === '23505') return false; // unique_violation
    throw error;
  }

  return true;
}

export class PostgresTaxTagRepository implements TaxTagRepository {
  /** Every tagged category, ordered by category id. */
  async list(): Promise<TaxTag[]> {
    const db: Db = getDb();
    const rows: TaxTag[] = await db.query<TaxTag>(
      'SELECT category_id, code FROM category_tax_tags ORDER BY category_id',
    );
    return rows;
  }
}
