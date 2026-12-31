import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PgliteDb } from '../database';
import type { Db } from '../database';
import { applyMigrations } from './migration';
import type { Migration } from './migration';
import { appMigrations } from './app';
import { userMigrations } from './user';

function upTo(migrations: readonly Migration[], version: number): readonly Migration[] {
  return migrations.filter((migration: Migration): boolean => migration.version <= version);
}

let db: Db;

beforeEach(() => {
  db = new PgliteDb(new PGlite());
});

afterEach(async () => {
  await db.close();
});

describe('app migration 0002', () => {
  it('replaces the per-user connections of version 1', async () => {
    await applyMigrations(db, upTo(appMigrations, 1), 'app_schema_migrations');
    await db.execute(
      `INSERT INTO app_users (username, db_host, db_port, db_name, db_user,
         db_password_ciphertext, db_password_iv, db_password_tag)
       VALUES ('alice', 'db', 5432, 'malva', 'malva', 'a', 'b', 'c')`,
    );

    await applyMigrations(db, appMigrations, 'app_schema_migrations');

    expect(await db.query('SELECT * FROM app_users')).toEqual([]);
    expect(await db.query('SELECT * FROM database_connection')).toEqual([]);
  });
});

describe('user migration 0005', () => {
  async function financeRows(): Promise<unknown[]> {
    return [
      await db.query('SELECT * FROM accounts'),
      await db.query('SELECT * FROM categories'),
      await db.query('SELECT * FROM transactions'),
    ];
  }

  it('deletes the settings and leaves the finance rows as they are', async () => {
    await applyMigrations(db, upTo(userMigrations, 4));
    await db.execute(
      `INSERT INTO accounts (holder_name, account_number, currency) VALUES ('A', '1', 'EUR')`,
    );
    await db.execute(`INSERT INTO categories (name) VALUES ('Food')`);
    await db.execute(
      `INSERT INTO transactions (account_id, category_id, booking_date, value_date, amount)
       SELECT accounts.id, categories.id, '2026-12-01', '2026-12-01', -12.5
       FROM accounts, categories`,
    );
    await db.execute(`INSERT INTO settings (key, value) VALUES ('date-presets', '[]')`);
    const before: unknown[] = await financeRows();

    await applyMigrations(db, userMigrations);

    expect(await financeRows()).toEqual(before);
    expect(await db.query('SELECT * FROM settings')).toEqual([]);
    await db.execute(
      `INSERT INTO settings (username, key, value) VALUES ('a', 'k', '1'), ('b', 'k', '2')`,
    );
    await expect(
      db.execute(`INSERT INTO settings (username, key, value) VALUES ('a', 'k', '3')`),
    ).rejects.toThrow('settings_pkey');
  });
});
