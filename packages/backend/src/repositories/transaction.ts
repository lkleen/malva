import type {
  TransactionAssignItem,
  TransactionAssignRequest,
  TransactionColumn,
  TransactionUpdateRequest,
  TransactionValue,
  TransactionsResponse,
} from '@malva/shared/contracts/transactions';
import { getDb } from '../db/database';
import type { Db } from '../db/database';
import { translatePostgresError } from './pg-errors';

/** The selected `transactions` columns, in response order — both the `SELECT` list and `columns`. */
export const TRANSACTION_COLUMNS: TransactionColumn[] = [
  'id',
  'account_id',
  'booking_date',
  'value_date',
  'amount',
  'balance',
  'counterparty_name',
  'counterparty_name2',
  'counterparty_account',
  'counterparty_bank_code',
  'purpose',
  'booking_text',
  'transaction_code',
  'end_to_end_id',
  'purpose_code',
  'customer_reference',
  'mandate_id',
  'creditor_id',
  'comment',
  'category_id',
  'pending',
  'bank_reference',
];

export type TransactionUpdateResult = 'updated' | 'not-found' | 'conflict';

export type TransactionAssignResult =
  { result: 'assigned' } | { result: 'conflict'; conflictIds: number[] };

/**
 * The `transactions` table. Only `comment` and `category_id` are ever written; an unknown
 * category throws `MissingReferenceError` (`category`).
 */
export interface TransactionRepository {
  /** Every row in `TRANSACTION_COLUMNS` order, as stored. */
  list(): Promise<TransactionsResponse>;
  /** Guarded by `request.expected`, a no-op update is `updated`. */
  update(id: number, request: TransactionUpdateRequest): Promise<TransactionUpdateResult>;
  /** All or nothing, every conflicting row reported. */
  assignCategory(request: TransactionAssignRequest): Promise<TransactionAssignResult>;
}

export class PostgresTransactionRepository implements TransactionRepository {
  async list(): Promise<TransactionsResponse> {
    const db: Db = getDb();
    const result: Awaited<ReturnType<Db['queryArrays']>> = await db.queryArrays(
      `SELECT ${TRANSACTION_COLUMNS.join(', ')} FROM transactions ORDER BY id`,
    );
    return { columns: TRANSACTION_COLUMNS, rows: result.rows as TransactionValue[][] };
  }

  /**
   * Changes `comment` and `category_id` of one row — no other column is ever written. The
   * `WHERE` clause also requires the row to still hold `expected` (`IS NOT DISTINCT FROM` is
   * NULL-safe), so a stale edit matches nothing instead of overwriting a newer change: check and
   * write are one atomic statement. An unknown category throws `MissingReferenceError` (`category`).
   */
  async update(id: number, request: TransactionUpdateRequest): Promise<TransactionUpdateResult> {
    const db: Db = getDb();
    const { expected, next } = request;

    let affected: number;
    try {
      affected = await db.execute(
        `UPDATE transactions
         SET comment = $1, category_id = $2
         WHERE id = $3
           AND comment IS NOT DISTINCT FROM $4
           AND category_id IS NOT DISTINCT FROM $5`,
        [next.comment, next.category_id, id, expected.comment, expected.category_id],
      );
    } catch (error: unknown) {
      throw translatePostgresError(error);
    }

    if (affected === 1) return 'updated';
    if (affected !== 0) {
      throw new Error(`Updating transaction ${id} affected ${affected} rows`);
    }

    // Nothing matched: either the row is gone or it no longer holds `expected`.
    const existing: { id: number }[] = await db.query<{ id: number }>(
      'SELECT id FROM transactions WHERE id = $1',
      [id],
    );
    return existing.length === 0 ? 'not-found' : 'conflict';
  }

  /**
   * Sets `category_id` on many rows in one DB transaction, all or nothing; `comment` is only
   * compared, never written. Each row is guarded like `update`'s `WHERE`: a row that no
   * longer holds `expected` (or is gone) matches nothing and is collected as a conflict. Any
   * conflict rolls everything back. An unknown category throws `MissingReferenceError`
   * (`category`) after the rollback.
   */
  async assignCategory(request: TransactionAssignRequest): Promise<TransactionAssignResult> {
    const db: Db = getDb();

    return await db
      .transaction(async (tx: Db) => {
        const conflictIds: number[] = [];

        // Ascending id order, so two overlapping bulk requests lock rows in the same order and
        // cannot deadlock each other.
        const items: TransactionAssignItem[] = [...request.items].sort(
          (a: TransactionAssignItem, b: TransactionAssignItem): number => a.id - b.id,
        );

        for (const item of items) {
          try {
            const affected: number = await tx.execute(
              `UPDATE transactions
             SET category_id = $1
             WHERE id = $2
               AND comment IS NOT DISTINCT FROM $3
               AND category_id IS NOT DISTINCT FROM $4`,
              [request.category_id, item.id, item.expected.comment, item.expected.category_id],
            );

            if (affected === 0) {
              conflictIds.push(item.id);
            } else if (affected !== 1) {
              throw new Error(`Assigning transaction ${item.id} affected ${affected} rows`);
            }
          } catch (error: unknown) {
            throw translatePostgresError(error);
          }
        }

        if (conflictIds.length > 0) {
          // Throw to roll back the transaction
          throw new ConflictError(conflictIds);
        }

        return { result: 'assigned' as const };
      })
      .catch((error: unknown) => {
        if (error instanceof ConflictError) {
          return { result: 'conflict' as const, conflictIds: error.conflictIds };
        }
        throw translatePostgresError(error);
      });
  }
}

/** Internal error to signal conflicts in assignCategory, so they can be caught and returned. */
class ConflictError extends Error {
  constructor(readonly conflictIds: number[]) {
    super('Assignment conflicts');
    this.name = 'ConflictError';
  }
}
