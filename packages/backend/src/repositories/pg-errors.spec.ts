import { describe, it, expect } from 'vitest';
import { translatePostgresError } from './pg-errors';
import {
  DuplicateKeyError,
  MissingReferenceError,
  StillReferencedError,
} from './repository-errors';

interface PgErrorFixture {
  code: string;
  constraint?: string;
  message?: string;
}

describe('translatePostgresError', () => {
  describe('unique constraint violations (23505)', () => {
    it('translates idx_app_users_database to DuplicateKeyError(Database)', () => {
      const pgError: PgErrorFixture = {
        code: '23505',
        constraint: 'idx_app_users_database',
        message: 'duplicate key value',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBeInstanceOf(DuplicateKeyError);
      expect((result as DuplicateKeyError).message).toBe('Database already exists');
      expect((result as DuplicateKeyError).cause).toBe(pgError);
    });

    it('translates tax_sections_pkey to DuplicateKeyError(Tax section code)', () => {
      const pgError: PgErrorFixture = {
        code: '23505',
        constraint: 'tax_sections_pkey',
        message: 'duplicate key value',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBeInstanceOf(DuplicateKeyError);
      expect((result as DuplicateKeyError).message).toBe('Tax section code already exists');
    });

    it('translates other unique violations to DuplicateKeyError(Key)', () => {
      const pgError: PgErrorFixture = {
        code: '23505',
        constraint: 'some_other_key',
        message: 'duplicate key value',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBeInstanceOf(DuplicateKeyError);
      expect((result as DuplicateKeyError).message).toBe('Key already exists');
    });

    it('translates unique violations without a constraint name', () => {
      const pgError: PgErrorFixture = {
        code: '23505',
        message: 'duplicate key value',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBeInstanceOf(DuplicateKeyError);
      expect((result as DuplicateKeyError).message).toBe('Key already exists');
    });
  });

  describe('foreign key violations (23503)', () => {
    it('translates category_id constraint to MissingReferenceError(category)', () => {
      const pgError: PgErrorFixture = {
        code: '23503',
        constraint: 'transactions_category_id_fkey',
        message: 'violates foreign key constraint',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBeInstanceOf(MissingReferenceError);
      expect((result as MissingReferenceError).reference).toBe('category');
      expect((result as MissingReferenceError).cause).toBe(pgError);
    });

    it('translates parent_id constraint to MissingReferenceError(parent)', () => {
      const pgError: PgErrorFixture = {
        code: '23503',
        constraint: 'categories_parent_id_fkey',
        message: 'violates foreign key constraint',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBeInstanceOf(MissingReferenceError);
      expect((result as MissingReferenceError).reference).toBe('parent');
    });

    it('translates account_id constraint to MissingReferenceError(account)', () => {
      const pgError: PgErrorFixture = {
        code: '23503',
        constraint: 'categories_account_id_fkey',
        message: 'violates foreign key constraint',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBeInstanceOf(MissingReferenceError);
      expect((result as MissingReferenceError).reference).toBe('account');
    });

    it('translates code constraint to MissingReferenceError(tax-section)', () => {
      const pgError: PgErrorFixture = {
        code: '23503',
        constraint: 'category_tax_tags_code_fkey',
        message: 'violates foreign key constraint',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBeInstanceOf(MissingReferenceError);
      expect((result as MissingReferenceError).reference).toBe('tax-section');
    });

    it('defaults to MissingReferenceError(category) for unknown FK constraints', () => {
      const pgError: PgErrorFixture = {
        code: '23503',
        constraint: 'unknown_fkey',
        message: 'violates foreign key constraint',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBeInstanceOf(MissingReferenceError);
      expect((result as MissingReferenceError).reference).toBe('category');
    });

    it('handles FK violations without a constraint name', () => {
      const pgError: PgErrorFixture = {
        code: '23503',
        message: 'violates foreign key constraint',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBeInstanceOf(MissingReferenceError);
      expect((result as MissingReferenceError).reference).toBe('category');
    });
  });

  describe('restrict violations (23001)', () => {
    it('translates ON DELETE RESTRICT violations to StillReferencedError', () => {
      const pgError: PgErrorFixture = {
        code: '23001',
        constraint: 'category_tax_tags_code_fkey',
        message: 'update or delete on table "tax_sections" violates RESTRICT setting',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBeInstanceOf(StillReferencedError);
      expect((result as StillReferencedError).cause).toBe(pgError);
    });
  });

  describe('passthrough', () => {
    it('returns the original error when no code is present', () => {
      const error: Error = new Error('Some error');

      const result: unknown = translatePostgresError(error);

      expect(result).toBe(error);
    });

    it('returns the original error for unrecognized error codes', () => {
      const pgError: PgErrorFixture = {
        code: '42P01',
        message: 'table does not exist',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBe(pgError);
    });

    it('returns the original error for check constraint violations', () => {
      const pgError: PgErrorFixture = {
        code: '23514',
        constraint: 'categories_color_check',
        message: 'violates check constraint',
      };

      const result: unknown = translatePostgresError(pgError);

      expect(result).toBe(pgError);
    });
  });
});
