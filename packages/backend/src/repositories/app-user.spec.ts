import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createTestAppDb } from '../db/test-db';
import type { Db } from '../db/database';
import type { EncryptedSecret } from '../db/credential-crypto';
import { PostgresAppUserRepository } from './app-user';
import type { AppUserDatabaseRecord } from './app-user';
import { DuplicateKeyError } from './repository-errors';

describe('PostgresAppUserRepository', () => {
  let appDb: Db;
  let repo: PostgresAppUserRepository;

  const secret: EncryptedSecret = {
    ciphertext: Buffer.from('ciphertext'),
    iv: Buffer.from('iv12345678901234'),
    tag: Buffer.from('tag1234567890123'),
  };

  beforeEach(async () => {
    appDb = await createTestAppDb();
    repo = new PostgresAppUserRepository(appDb);
  });

  afterEach(async () => {
    await appDb.close();
  });

  describe('getDatabase', () => {
    it('returns null when the user has no database configured', async () => {
      const record: AppUserDatabaseRecord | null = await repo.getDatabase('alice');

      expect(record).toBeNull();
    });

    it('returns the user database settings with encrypted password', async () => {
      await appDb.execute(
        `INSERT INTO app_users (username, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag, db_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
        [
          'alice',
          'hibiscus-db',
          3306,
          'alice_db',
          'alice',
          secret.ciphertext,
          secret.iv,
          secret.tag,
          5,
        ],
      );

      const record: AppUserDatabaseRecord | null = await repo.getDatabase('alice');

      expect(record).toEqual({
        settings: {
          host: 'hibiscus-db',
          port: 3306,
          name: 'alice_db',
          user: 'alice',
        },
        password: {
          // PGlite returns Uint8Array instead of Buffer
          ciphertext: expect.any(Uint8Array),
          iv: expect.any(Uint8Array),
          tag: expect.any(Uint8Array),
        },
        version: 5,
      });
      // Verify the binary data matches
      expect(Buffer.from(record!.password.ciphertext)).toEqual(secret.ciphertext);
      expect(Buffer.from(record!.password.iv)).toEqual(secret.iv);
      expect(Buffer.from(record!.password.tag)).toEqual(secret.tag);
    });
  });

  describe('isDatabaseUsedByOther', () => {
    it('returns false when no other user has the same database', async () => {
      await appDb.execute(
        `INSERT INTO app_users (username, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag, db_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
        ['alice', 'host-a', 5432, 'db-a', 'alice', secret.ciphertext, secret.iv, secret.tag, 0],
      );

      const isUsed: boolean = await repo.isDatabaseUsedByOther('bob', {
        host: 'host-b',
        port: 5432,
        name: 'db-b',
        user: 'bob',
      });

      expect(isUsed).toBe(false);
    });

    it('returns true when another user has the same database', async () => {
      await appDb.execute(
        `INSERT INTO app_users (username, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag, db_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
        [
          'alice',
          'shared-host',
          5432,
          'shared-db',
          'alice',
          secret.ciphertext,
          secret.iv,
          secret.tag,
          0,
        ],
      );

      const isUsed: boolean = await repo.isDatabaseUsedByOther('bob', {
        host: 'shared-host',
        port: 5432,
        name: 'shared-db',
        user: 'bob',
      });

      expect(isUsed).toBe(true);
    });

    it('compares host case-insensitively', async () => {
      await appDb.execute(
        `INSERT INTO app_users (username, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag, db_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
        ['alice', 'Hibiscus-DB', 5432, 'db', 'alice', secret.ciphertext, secret.iv, secret.tag, 0],
      );

      const isUsed: boolean = await repo.isDatabaseUsedByOther('bob', {
        host: 'hibiscus-db',
        port: 5432,
        name: 'db',
        user: 'bob',
      });

      expect(isUsed).toBe(true);
    });

    it('returns false when the same user has the database', async () => {
      await appDb.execute(
        `INSERT INTO app_users (username, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag, db_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
        ['alice', 'host', 5432, 'db', 'alice', secret.ciphertext, secret.iv, secret.tag, 0],
      );

      const isUsed: boolean = await repo.isDatabaseUsedByOther('alice', {
        host: 'host',
        port: 5432,
        name: 'db',
        user: 'alice',
      });

      expect(isUsed).toBe(false);
    });
  });

  describe('saveDatabase', () => {
    it('creates a new user database row with version 0', async () => {
      await repo.saveDatabase({
        username: 'alice',
        settings: {
          host: 'localhost',
          port: 5432,
          name: 'alice_db',
          user: 'alice',
        },
        password: secret,
      });

      const rows: { username: string; db_host: string; db_version: number }[] = await appDb.query<{
        username: string;
        db_host: string;
        db_version: number;
      }>('SELECT username, db_host, db_version FROM app_users WHERE username = $1', ['alice']);

      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual({
        username: 'alice',
        db_host: 'localhost',
        db_version: 0,
      });
    });

    it('updates an existing user database row and increments version', async () => {
      await appDb.execute(
        `INSERT INTO app_users (username, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag, db_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
        ['alice', 'old-host', 5432, 'old-db', 'alice', secret.ciphertext, secret.iv, secret.tag, 3],
      );

      await repo.saveDatabase({
        username: 'alice',
        settings: {
          host: 'new-host',
          port: 5433,
          name: 'new-db',
          user: 'alice',
        },
        password: secret,
      });

      const rows: { db_host: string; db_port: number; db_version: number }[] = await appDb.query<{
        db_host: string;
        db_port: number;
        db_version: number;
      }>('SELECT db_host, db_port, db_version FROM app_users WHERE username = $1', ['alice']);

      expect(rows[0]).toEqual({
        db_host: 'new-host',
        db_port: 5433,
        db_version: 4,
      });
    });

    it('stores the encrypted password fields', async () => {
      await repo.saveDatabase({
        username: 'alice',
        settings: {
          host: 'localhost',
          port: 5432,
          name: 'alice_db',
          user: 'alice',
        },
        password: secret,
      });

      const rows: {
        db_password_ciphertext: Uint8Array;
        db_password_iv: Uint8Array;
        db_password_tag: Uint8Array;
      }[] = await appDb.query<{
        db_password_ciphertext: Uint8Array;
        db_password_iv: Uint8Array;
        db_password_tag: Uint8Array;
      }>(
        'SELECT db_password_ciphertext, db_password_iv, db_password_tag FROM app_users WHERE username = $1',
        ['alice'],
      );

      // PGlite returns Uint8Array; verify content matches
      expect(Buffer.from(rows[0]!.db_password_ciphertext)).toEqual(secret.ciphertext);
      expect(Buffer.from(rows[0]!.db_password_iv)).toEqual(secret.iv);
      expect(Buffer.from(rows[0]!.db_password_tag)).toEqual(secret.tag);
    });

    it('throws DuplicateKeyError when another user has the same database', async () => {
      await appDb.execute(
        `INSERT INTO app_users (username, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag, db_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
        [
          'alice',
          'shared-host',
          5432,
          'shared-db',
          'alice',
          secret.ciphertext,
          secret.iv,
          secret.tag,
          0,
        ],
      );

      const promise: Promise<void> = repo.saveDatabase({
        username: 'bob',
        settings: {
          host: 'shared-host',
          port: 5432,
          name: 'shared-db',
          user: 'bob',
        },
        password: secret,
      });

      await expect(promise).rejects.toThrow(DuplicateKeyError);
    });

    it('enforces case-insensitive uniqueness on host via the unique index', async () => {
      await appDb.execute(
        `INSERT INTO app_users (username, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag, db_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
        ['alice', 'Shared-Host', 5432, 'db', 'alice', secret.ciphertext, secret.iv, secret.tag, 0],
      );

      const promise: Promise<void> = repo.saveDatabase({
        username: 'bob',
        settings: {
          host: 'shared-host',
          port: 5432,
          name: 'db',
          user: 'bob',
        },
        password: secret,
      });

      await expect(promise).rejects.toThrow(DuplicateKeyError);
    });
  });

  describe('listUsersWithDatabase', () => {
    it('returns every user with a database set up, ordered by username', async () => {
      await appDb.execute(
        `INSERT INTO app_users (username, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag, db_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
        ['charlie', 'host-c', 5432, 'db-c', 'charlie', secret.ciphertext, secret.iv, secret.tag, 0],
      );
      await appDb.execute(
        `INSERT INTO app_users (username, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag, db_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
        ['alice', 'host-a', 5432, 'db-a', 'alice', secret.ciphertext, secret.iv, secret.tag, 0],
      );

      const users: string[] = await repo.listUsersWithDatabase();

      expect(users).toEqual(['alice', 'charlie']);
    });

    it('returns an empty array when no users have a database', async () => {
      const users: string[] = await repo.listUsersWithDatabase();

      expect(users).toEqual([]);
    });
  });
});
