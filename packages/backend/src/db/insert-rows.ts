import type { Db } from './database';

/** Rows per multi-row `INSERT` (transactions: 22 parameters each, well below Postgres's limit). */
const INSERT_BATCH_SIZE: number = 1000;

/** One multi-row `INSERT` per batch: `table`, its `columns`, and the `rows` to write. */
export interface BulkInsert<T> {
  readonly table: string;
  readonly columns: readonly (keyof T & string)[];
  readonly rows: readonly T[];
}

/** Inserts `insert.rows` in batches of multi-row `INSERT`s inside `tx`. */
export async function insertRows<T>(tx: Db, insert: BulkInsert<T>): Promise<void> {
  const width: number = insert.columns.length;
  for (let start: number = 0; start < insert.rows.length; start += INSERT_BATCH_SIZE) {
    const batch: readonly T[] = insert.rows.slice(start, start + INSERT_BATCH_SIZE);
    const params: unknown[] = [];
    const values: string[] = batch.map((row: T, index: number): string => {
      for (const column of insert.columns) params.push(row[column]);
      const placeholders: string[] = insert.columns.map(
        (_column: string, offset: number): string => `$${index * width + offset + 1}`,
      );
      return `(${placeholders.join(', ')})`;
    });
    await tx.execute(
      `INSERT INTO ${insert.table} (${insert.columns.join(', ')}) VALUES ${values.join(', ')}`,
      params,
    );
  }
}
