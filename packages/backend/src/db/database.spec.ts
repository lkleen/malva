import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  currentUser,
  DatabaseNotConfiguredError,
  getDb,
  inTransaction,
  PG_TYPES,
  PgliteDb,
  runWithUserContext,
} from './database';
import type { Db } from './database';

let db: Db;

beforeAll(async () => {
  db = new PgliteDb(new PGlite());
  await db.execute('CREATE TABLE items (id INTEGER PRIMARY KEY, amount NUMERIC(15, 2))');
});

afterAll(async () => {
  await db.close();
});

const TYPED_SQL = `SELECT 12.5::numeric(15, 2) AS amount, DATE '2026-03-01' AS day,
  TIMESTAMPTZ '2026-03-01 23:30:00+02' AS at, 9007199254740::int8 AS big,
  '{"a":[1]}'::jsonb AS doc, NULL::date AS nothing`;

describe('PgliteDb type parsers', () => {
  it('reads numeric as number, date as text, timestamptz as ISO, int8 as number', async () => {
    expect(await db.query(TYPED_SQL)).toEqual([
      {
        amount: 12.5,
        day: '2026-03-01',
        at: '2026-03-01T21:30:00.000Z',
        big: 9007199254740,
        doc: { a: [1] },
        nothing: null,
      },
    ]);
  });

  it('parses the same way in array rows', async () => {
    expect(await db.queryArrays(TYPED_SQL)).toEqual({
      columns: ['amount', 'day', 'at', 'big', 'doc', 'nothing'],
      rows: [[12.5, '2026-03-01', '2026-03-01T21:30:00.000Z', 9007199254740, { a: [1] }, null]],
    });
  });
});

describe('PG_TYPES', () => {
  it('uses the app parsers for text values and pg’s own for the rest', () => {
    expect(PG_TYPES.getTypeParser(1082, 'text')('2026-03-01')).toBe('2026-03-01');
    expect(PG_TYPES.getTypeParser(1700, 'text')('12.50')).toBe(12.5);
    expect(PG_TYPES.getTypeParser(20)('42')).toBe(42);
    expect(PG_TYPES.getTypeParser(1114)('2026-03-01 10:00:00')).toBe('2026-03-01T10:00:00.000Z');
    expect(PG_TYPES.getTypeParser(16)('t')).toBe(true);
  });
});

describe('PgliteDb transactions', () => {
  it('commits on success and counts the affected rows', async () => {
    const affected: number = await db.transaction((tx: Db) =>
      tx.execute('INSERT INTO items (id, amount) VALUES (1, 1), (2, 2)'),
    );

    expect(affected).toBe(2);
    expect(await db.query('SELECT id FROM items ORDER BY id')).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it('rolls back everything on failure and rethrows', async () => {
    await expect(
      db.transaction(async (tx: Db) => {
        await tx.execute('INSERT INTO items (id) VALUES (3)');
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');

    expect(await db.query('SELECT id FROM items WHERE id = 3')).toEqual([]);
  });

  it('rolls a failed nested transaction back to its savepoint only', async () => {
    await db.transaction(async (tx: Db) => {
      await tx.execute('INSERT INTO items (id) VALUES (4)');
      await expect(
        tx.transaction(async (nested: Db) => {
          await nested.execute('INSERT INTO items (id) VALUES (5)');
          throw new Error('inner');
        }),
      ).rejects.toThrow('inner');
    });

    expect(await db.query('SELECT id FROM items WHERE id IN (4, 5)')).toEqual([{ id: 4 }]);
  });
});

describe('user context', () => {
  it('gives the user and database inside, and throws outside or without a database', () => {
    expect(() => currentUser()).toThrow(DatabaseNotConfiguredError);
    expect(() => getDb()).toThrow(DatabaseNotConfiguredError);

    runWithUserContext({ user: 'alice', database: db }, () => {
      expect(currentUser()).toBe('alice');
      expect(getDb()).toBe(db);
    });
    runWithUserContext({ user: 'bob', database: null }, () => {
      expect(currentUser()).toBe('bob');
      expect(() => getDb()).toThrow(DatabaseNotConfiguredError);
    });
  });

  it('has a database but no user in scheduled work', () => {
    runWithUserContext({ user: null, database: db }, () => {
      expect(getDb()).toBe(db);
      expect(() => currentUser()).toThrow('no signed-in user');
    });
  });

  it('keeps the user, or none, inside inTransaction and rolls back on failure', async () => {
    await runWithUserContext({ user: 'alice', database: db }, () =>
      inTransaction(async (): Promise<void> => {
        expect(currentUser()).toBe('alice');
        expect(getDb()).not.toBe(db);
      }),
    );
    await expect(
      runWithUserContext({ user: null, database: db }, () =>
        inTransaction(async (): Promise<void> => {
          expect(() => currentUser()).toThrow('no signed-in user');
          await getDb().execute('INSERT INTO items (id) VALUES (6)');
          throw new Error('undo');
        }),
      ),
    ).rejects.toThrow('undo');
    expect(await db.query('SELECT id FROM items WHERE id = 6')).toEqual([]);
  });
});
