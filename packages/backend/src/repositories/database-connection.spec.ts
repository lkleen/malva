import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestAppDb } from '../db/test-db';
import type { Db } from '../db/database';
import { PostgresAppUserRepository } from './app-user';
import { PostgresDatabaseConnectionRepository } from './database-connection';
import type { DatabaseConnectionRecord, DatabaseConnectionWrite } from './database-connection';

const write: DatabaseConnectionWrite = {
  settings: { host: 'finance-db', port: 5432, name: 'malva', user: 'malva' },
  password: {
    ciphertext: Buffer.from('ciphertext'),
    iv: Buffer.from('iv1234567890'),
    tag: Buffer.from('tag1234567890123'),
  },
  savedBy: 'alice',
};

describe('PostgresDatabaseConnectionRepository', () => {
  let appDb: Db;
  let repo: PostgresDatabaseConnectionRepository;
  let users: PostgresAppUserRepository;

  beforeEach(async () => {
    appDb = await createTestAppDb();
    repo = new PostgresDatabaseConnectionRepository(appDb);
    users = new PostgresAppUserRepository(appDb);
  });

  afterEach(async () => {
    await appDb.close();
  });

  async function stored(): Promise<DatabaseConnectionRecord> {
    const record: DatabaseConnectionRecord | null = await repo.get();
    if (record === null) throw new Error('No connection is stored');
    return record;
  }

  it('returns null until the connection is saved', async () => {
    expect(await repo.get()).toBeNull();
  });

  it('stores the connection and makes the first saver an owner', async () => {
    await repo.save(write);

    const record: DatabaseConnectionRecord = await stored();
    expect(record.settings).toEqual(write.settings);
    expect(record.version).toBe(0);
    // PGlite returns a Uint8Array for BYTEA
    expect(Buffer.from(record.password.ciphertext)).toEqual(write.password.ciphertext);
    expect(Buffer.from(record.password.iv)).toEqual(write.password.iv);
    expect(Buffer.from(record.password.tag)).toEqual(write.password.tag);
    expect(await users.list()).toEqual([{ username: 'alice', role: 'owner', requestedAt: null }]);
  });

  it("turns the first saver's open request into the owner role", async () => {
    await users.requestAccess('alice');

    await repo.save(write);

    expect((await users.find('alice'))?.role).toBe('owner');
  });

  it('updates the one row and raises the version, leaving the users alone', async () => {
    await repo.save(write);

    await repo.save({ ...write, settings: { ...write.settings, name: 'other' }, savedBy: 'bob' });
    await repo.save({ ...write, settings: { ...write.settings, name: 'third' } });

    const record: DatabaseConnectionRecord = await stored();
    expect(record.settings.name).toBe('third');
    expect(record.version).toBe(2);
    expect(await users.find('bob')).toBeNull();
  });

  it('stores nothing when the owner cannot be written', async () => {
    await appDb.execute('DROP TABLE app_users');

    await expect(repo.save(write)).rejects.toThrow('app_users');

    expect(await repo.get()).toBeNull();
  });

  it('allows no second row', async () => {
    await repo.save(write);

    await expect(
      appDb.execute(
        `INSERT INTO database_connection (id, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag)
         SELECT false, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag
         FROM database_connection`,
      ),
    ).rejects.toThrow('database_connection_id_check');
  });
});
