import { logger } from '../../logging/logger';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { PgliteDb } from '../database';
import type { Db } from '../database';
import {
  SchemaTooNewError,
  applyMigrations,
  assertSchemaNotTooNew,
  inspectSchema,
  latestMigrationVersion,
} from './migration';
import type { Migration } from './migration';

let db: Db;

const createNotes: Migration = {
  version: 1,
  name: 'notes',
  async up(tx: Db): Promise<void> {
    await tx.execute('CREATE TABLE notes (id INTEGER PRIMARY KEY)');
  },
};
const addText: Migration = {
  version: 2,
  name: 'notes text',
  async up(tx: Db): Promise<void> {
    await tx.execute('ALTER TABLE notes ADD COLUMN text TEXT');
  },
};

async function appliedVersions(): Promise<number[]> {
  const rows: { version: number }[] = await db.query<{ version: number }>(
    'SELECT version FROM schema_migrations ORDER BY version',
  );
  return rows.map((row) => row.version);
}

beforeEach(() => {
  db = new PgliteDb(new PGlite());
  vi.spyOn(logger, 'info').mockImplementation(() => undefined);
});

afterEach(async () => {
  await db.close();
  vi.restoreAllMocks();
});

describe('inspectSchema', () => {
  it('tells an empty database, a Malva database and one with other tables apart', async () => {
    expect(await inspectSchema(db)).toEqual({ state: 'empty', version: null });

    await applyMigrations(db, [createNotes]);
    expect(await inspectSchema(db)).toEqual({ state: 'malva', version: 1 });

    const other: Db = new PgliteDb(new PGlite());
    await other.execute('CREATE TABLE konto (id INTEGER PRIMARY KEY)');
    expect(await inspectSchema(other)).toEqual({ state: 'other', version: null });
    await other.close();
  });

  it('never takes the app database for a user database', async () => {
    await applyMigrations(db, [createNotes], 'app_schema_migrations');

    expect(await inspectSchema(db)).toEqual({ state: 'other', version: null });
  });
});

describe('applyMigrations', () => {
  it('applies the pending migrations in version order, once each', async () => {
    await applyMigrations(db, [addText, createNotes]);
    await applyMigrations(db, [createNotes, addText]);

    expect(await appliedVersions()).toEqual([1, 2]);
    await db.execute(`INSERT INTO notes (id, text) VALUES (1, 'x')`);
  });

  it('applies only the new migration to a database on an older version', async () => {
    await applyMigrations(db, [createNotes]);
    const up: MockInstance<Migration['up']> = vi.spyOn(createNotes, 'up');

    await applyMigrations(db, [createNotes, addText]);

    expect(up).not.toHaveBeenCalled();
    expect(await appliedVersions()).toEqual([1, 2]);
  });

  it('rolls a failing migration back and records nothing for it', async () => {
    const failing: Migration = {
      version: 2,
      name: 'failing',
      async up(tx: Db): Promise<void> {
        await tx.execute('CREATE TABLE half (id INTEGER)');
        throw new Error('broken migration');
      },
    };

    await expect(applyMigrations(db, [createNotes, failing])).rejects.toThrow('broken migration');

    expect(await appliedVersions()).toEqual([1]);
    expect(await db.query(`SELECT tablename FROM pg_tables WHERE tablename = 'half'`)).toEqual([]);
  });

  it('refuses a database on a newer version and applies nothing', async () => {
    await applyMigrations(db, [createNotes, addText]);
    const fresh: Migration = { ...createNotes, up: vi.fn() };

    await expect(applyMigrations(db, [fresh])).rejects.toBeInstanceOf(SchemaTooNewError);
    expect(fresh.up).not.toHaveBeenCalled();
  });
});

describe('assertSchemaNotTooNew', () => {
  it('passes up to the latest known version and throws above it', () => {
    expect(latestMigrationVersion([addText, createNotes])).toBe(2);
    expect(latestMigrationVersion([])).toBe(0);

    expect(() =>
      assertSchemaNotTooNew({ state: 'empty', version: null }, [createNotes]),
    ).not.toThrow();
    expect(() =>
      assertSchemaNotTooNew({ state: 'malva', version: 1 }, [createNotes]),
    ).not.toThrow();
    expect(() => assertSchemaNotTooNew({ state: 'malva', version: 2 }, [createNotes])).toThrow(
      new SchemaTooNewError(2, 1),
    );
  });
});
