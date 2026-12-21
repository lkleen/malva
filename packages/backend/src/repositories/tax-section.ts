import type {
  TaxSection,
  TaxSectionCode,
  TaxSectionUpdateRequest,
} from '@malva/shared/contracts/tax-tags';
import { getDb } from '../db/database';
import type { Db } from '../db/database';
import { DuplicateKeyError, StillReferencedError } from './repository-errors';
import { translatePostgresError } from './pg-errors';
import type { PostgresErrorFields } from './pg-errors';
import { TAX_NOT_RELEVANT_CODE } from '../tax/tax-section-defaults';

export type TaxSectionUpdateResult = 'updated' | 'not-found' | 'conflict' | 'duplicate';

/**
 * The `tax_sections` table. St-0 (not tax-relevant) is seeded by the migration and may never be
 * edited or deleted; routes answer `400` before calling the repository. An attempt to delete a
 * section that is still a category's tag throws `StillReferencedError` (`in-use`).
 */
export interface TaxSectionRepository {
  /** Every row except St-0, ordered by `code`. */
  list(): Promise<TaxSection[]>;
  /** Creates one section; `code` must be unique. */
  create(section: TaxSection): Promise<void>;
  /** Guarded by `expected`; `next.code` may differ (carries the tags along ON UPDATE CASCADE). */
  update(code: TaxSectionCode, request: TaxSectionUpdateRequest): Promise<TaxSectionUpdateResult>;
  /** Refuses when a category's tag still names this section (FK RESTRICT). */
  delete(code: TaxSectionCode): Promise<'deleted' | 'not-found'>;
}

export class PostgresTaxSectionRepository implements TaxSectionRepository {
  async list(): Promise<TaxSection[]> {
    const db: Db = getDb();
    const rows: TaxSection[] = await db.query<TaxSection>(
      `SELECT code, name, form, belongs, excludes, receipts, note
       FROM tax_sections
       WHERE code != $1
       ORDER BY code`,
      [TAX_NOT_RELEVANT_CODE],
    );
    return rows;
  }

  async create(section: TaxSection): Promise<void> {
    const db: Db = getDb();
    try {
      await db.execute(
        `INSERT INTO tax_sections (code, name, form, belongs, excludes, receipts, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          section.code,
          section.name,
          section.form,
          section.belongs,
          section.excludes,
          section.receipts,
          section.note,
        ],
      );
    } catch (error: unknown) {
      throw translatePostgresError(error);
    }
  }

  /**
   * Updates one section if it still holds `expected`. `next.code` may differ: the FK on
   * `category_tax_tags.code` is ON UPDATE CASCADE, so the tags follow the renamed code. A no-op
   * update is `updated`.
   */
  async update(
    code: TaxSectionCode,
    request: TaxSectionUpdateRequest,
  ): Promise<TaxSectionUpdateResult> {
    const { expected, next } = request;
    const db: Db = getDb();

    try {
      return await db.transaction(async (tx: Db) => {
        // Guard: the row must still hold `expected`
        const affected: number = await tx.execute(
          `UPDATE tax_sections
           SET code = $1, name = $2, form = $3, belongs = $4, excludes = $5, receipts = $6, note = $7
           WHERE code = $8
             AND name IS NOT DISTINCT FROM $9
             AND form IS NOT DISTINCT FROM $10
             AND belongs IS NOT DISTINCT FROM $11
             AND excludes IS NOT DISTINCT FROM $12
             AND receipts IS NOT DISTINCT FROM $13
             AND note IS NOT DISTINCT FROM $14`,
          [
            next.code,
            next.name,
            next.form,
            next.belongs,
            next.excludes,
            next.receipts,
            next.note,
            code,
            expected.name,
            expected.form,
            expected.belongs,
            expected.excludes,
            expected.receipts,
            expected.note,
          ],
        );

        if (affected === 1) return 'updated';
        if (affected !== 0) {
          throw new Error(`Updating tax section ${code} affected ${affected} rows`);
        }

        // Guard failed: not-found or conflict
        const stillExists: { code: string }[] = await tx.query<{ code: string }>(
          'SELECT code FROM tax_sections WHERE code = $1',
          [code],
        );
        return stillExists.length === 0 ? 'not-found' : 'conflict';
      });
    } catch (error: unknown) {
      const translated: unknown = translatePostgresError(error);
      if (translated instanceof DuplicateKeyError) {
        return 'duplicate';
      }
      throw translated;
    }
  }

  /**
   * Deletes one section. The FK on `category_tax_tags.code` is ON DELETE RESTRICT, so a section
   * that is still a category's tag throws `StillReferencedError`.
   */
  async delete(code: TaxSectionCode): Promise<'deleted' | 'not-found'> {
    const db: Db = getDb();
    try {
      const affected: number = await db.execute('DELETE FROM tax_sections WHERE code = $1', [code]);
      return affected === 0 ? 'not-found' : 'deleted';
    } catch (error: unknown) {
      const pgError: Pick<PostgresErrorFields, 'code'> = error as PostgresErrorFields;
      if (pgError.code === '23001' || pgError.code === '23503') {
        // Restrict violation (23001) or foreign key violation (23503): section is still referenced
        throw new StillReferencedError('Tax section', { cause: error });
      }
      throw error;
    }
  }
}
