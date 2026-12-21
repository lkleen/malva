import {
  DuplicateKeyError,
  MissingReferenceError,
  StillReferencedError,
} from './repository-errors';
import type { MissingReference } from './repository-errors';

export { DuplicateKeyError, MissingReferenceError, StillReferencedError };
export type { MissingReference };

/**
 * PostgreSQL error codes:
 * - 23505: unique_violation
 * - 23503: foreign_key_violation
 * - 23001: restrict_violation (delete/update prevented by ON DELETE RESTRICT / ON UPDATE RESTRICT)
 * - 23514: check_violation
 */

export interface PostgresErrorFields {
  code?: string;
  constraint?: string;
  message?: string;
}

/**
 * Map a PostgreSQL error to a domain error based on its code and constraint name. Returns the
 * mapped error if recognized, otherwise returns the original error.
 */
export function translatePostgresError(error: unknown): unknown {
  const pgError: PostgresErrorFields = error as PostgresErrorFields;

  if (!pgError.code) return error;

  // Unique constraint violation → DuplicateKeyError
  if (pgError.code === '23505') {
    const constraint: string = pgError.constraint ?? 'unknown';
    if (constraint === 'idx_app_users_database') {
      return new DuplicateKeyError('Database', { cause: error });
    }
    if (constraint === 'tax_sections_pkey') {
      return new DuplicateKeyError('Tax section code', { cause: error });
    }
    return new DuplicateKeyError('Key', { cause: error });
  }

  // Foreign key violation → MissingReferenceError
  if (pgError.code === '23503') {
    const constraint: string = pgError.constraint ?? '';
    let reference: MissingReference;

    if (constraint.includes('category_id')) {
      reference = 'category';
    } else if (constraint.includes('parent_id')) {
      reference = 'parent';
    } else if (constraint.includes('account_id')) {
      reference = 'account';
    } else if (constraint.includes('code')) {
      reference = 'tax-section';
    } else {
      // Generic fallback
      reference = 'category';
    }

    return new MissingReferenceError(reference, { cause: error });
  }

  // Restrict violation (delete/update prevented by ON DELETE RESTRICT / ON UPDATE RESTRICT)
  if (pgError.code === '23001') {
    return new StillReferencedError('Tax section', { cause: error });
  }

  return error;
}
