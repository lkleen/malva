import { PGlite } from '@electric-sql/pglite';
import type { Db } from './database';
import { PgliteDb } from './database';
import { applyMigrations } from './migrations/migration';
import { appMigrations } from './migrations/app';
import { userMigrations } from './migrations/user';

/**
 * Create an in-memory PGlite database with user migrations applied. Used in repository specs to
 * test against a real database instead of SQL-text mocks.
 */
export async function createTestDb(): Promise<Db> {
  const pglite: PGlite = new PGlite();
  const db: Db = new PgliteDb(pglite);
  await applyMigrations(db, userMigrations);
  return db;
}

/**
 * Create an in-memory PGlite database with app migrations applied. Used in app-user repository
 * specs to test against a real app database instead of SQL-text mocks.
 */
export async function createTestAppDb(): Promise<Db> {
  const pglite: PGlite = new PGlite();
  const db: Db = new PgliteDb(pglite);
  await applyMigrations(db, appMigrations, 'app_schema_migrations');
  return db;
}
