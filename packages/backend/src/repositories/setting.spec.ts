import { describe, it, expect, beforeEach } from 'vitest';
import { createTestDb } from '../db/test-db';
import type { Db } from '../db/database';
import { runWithUserContext } from '../db/database';
import { PostgresSettingRepository } from './setting';

describe('PostgresSettingRepository', () => {
  let db: Db;
  let repo: PostgresSettingRepository;

  beforeEach(async () => {
    db = await createTestDb();
    repo = new PostgresSettingRepository();
  });

  describe('get', () => {
    it('returns undefined for a key that does not exist', async () => {
      const value = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.get('nonexistent'),
      );

      expect(value).toBeUndefined();
    });

    it('returns the parsed JSONB value for an existing key', async () => {
      await db.execute(
        `INSERT INTO settings (username, key, value, updated_at) VALUES ('test', $1, $2, now())`,
        ['theme', JSON.stringify('dark')],
      );

      const value = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.get('theme'),
      );

      expect(value).toBe('dark');
    });

    it('returns complex JSON objects', async () => {
      const data = { nested: { count: 42, items: ['a', 'b'] }, active: true };
      await db.execute(
        `INSERT INTO settings (username, key, value, updated_at) VALUES ('test', $1, $2, now())`,
        ['config', JSON.stringify(data)],
      );

      const value = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.get('config'),
      );

      expect(value).toEqual(data);
    });
  });

  describe('put', () => {
    it('inserts a new setting', async () => {
      await runWithUserContext({ user: 'test', database: db }, () =>
        repo.put({ key: 'lang', value: 'en' }),
      );

      const rows = await db.query<{ key: string; value: unknown }>(
        'SELECT key, value FROM settings WHERE key = $1',
        ['lang'],
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]!.value).toBe('en');
    });

    it('updates an existing setting atomically', async () => {
      await runWithUserContext({ user: 'test', database: db }, () =>
        repo.put({ key: 'counter', value: 1 }),
      );
      await runWithUserContext({ user: 'test', database: db }, () =>
        repo.put({ key: 'counter', value: 2 }),
      );

      const rows = await db.query<{ value: unknown }>('SELECT value FROM settings WHERE key = $1', [
        'counter',
      ]);

      expect(rows).toHaveLength(1);
      expect(rows[0]!.value).toBe(2);
    });

    it('round-trips complex JSON values', async () => {
      const data = { array: [1, 2, 3], obj: { x: 'y' }, nil: null };

      await runWithUserContext({ user: 'test', database: db }, () =>
        repo.put({ key: 'data', value: data }),
      );

      const value = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.get('data'),
      );

      expect(value).toEqual(data);
    });

    it('round-trips numbers, booleans, strings, and null', async () => {
      await runWithUserContext({ user: 'test', database: db }, async () => {
        await repo.put({ key: 'num', value: 123.45 });
        await repo.put({ key: 'bool', value: true });
        await repo.put({ key: 'str', value: 'hello' });
        await repo.put({ key: 'nil', value: null });
      });

      const values = await runWithUserContext({ user: 'test', database: db }, async () => ({
        num: await repo.get('num'),
        bool: await repo.get('bool'),
        str: await repo.get('str'),
        nil: await repo.get('nil'),
      }));

      expect(values).toEqual({
        num: 123.45,
        bool: true,
        str: 'hello',
        nil: null,
      });
    });
  });

  describe('delete', () => {
    it('removes an existing setting', async () => {
      await db.execute(
        `INSERT INTO settings (username, key, value, updated_at) VALUES ('test', $1, $2, now())`,
        ['temp', JSON.stringify('value')],
      );

      await runWithUserContext({ user: 'test', database: db }, () => repo.delete('temp'));

      const rows = await db.query<{ key: string }>('SELECT key FROM settings WHERE key = $1', [
        'temp',
      ]);

      expect(rows).toHaveLength(0);
    });

    it('does nothing when the key does not exist', async () => {
      await runWithUserContext({ user: 'test', database: db }, () => repo.delete('nonexistent'));

      // No error
    });
  });

  describe('per user', () => {
    function as<T>(user: string, fn: () => Promise<T>): Promise<T> {
      return runWithUserContext({ user, database: db }, fn);
    }

    it('keeps the same key apart for each user', async () => {
      await as('alice', () => repo.put({ key: 'lang', value: 'en' }));
      await as('bob', () => repo.put({ key: 'lang', value: 'de' }));

      expect(await as('alice', () => repo.get('lang'))).toBe('en');
      expect(await as('bob', () => repo.get('lang'))).toBe('de');
      expect(await as('carol', () => repo.get('lang'))).toBeUndefined();
    });

    it("deletes only the current user's value", async () => {
      await as('alice', () => repo.put({ key: 'lang', value: 'en' }));
      await as('bob', () => repo.put({ key: 'lang', value: 'de' }));

      await as('alice', () => repo.delete('lang'));

      expect(await as('alice', () => repo.get('lang'))).toBeUndefined();
      expect(await as('bob', () => repo.get('lang'))).toBe('de');
    });
  });
});
