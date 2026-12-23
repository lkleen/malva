import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { UserDatabaseSettings } from '@malva/shared/contracts/user';

vi.mock('./migrations/migration', async (importOriginal) => {
  const actual: typeof import('./migrations/migration') = await importOriginal();
  return { ...actual, applyMigrations: vi.fn(), inspectSchema: vi.fn() };
});

import { captureLogs } from '../logging/testing/capture-logs.fixture';
import type { LogCapture } from '../logging/testing/capture-logs.fixture';
import type { AppUserDatabaseRecord } from '../repositories/app-user';
import type { DatabaseConnectionTarget } from './connection';
import { CredentialCrypto } from './credential-crypto';
import { currentUser, getDb, PgliteDb } from './database';
import type { Db } from './database';
import { applyMigrations, inspectSchema, latestMigrationVersion } from './migrations/migration';
import { userMigrations } from './migrations/user';
import { UserPools } from './user-pools';
import type { UserDatabaseLookup } from './user-databases';

let actualMigration: typeof import('./migrations/migration');

beforeAll(async () => {
  actualMigration = await vi.importActual('./migrations/migration');
});

/** A stand-in for a user's pool; `id` tells them apart, `close` is the pool's `end`. */
interface FakeDb extends Db {
  readonly id: number;
  readonly close: Mock<() => Promise<void>>;
}

const crypto: CredentialCrypto = new CredentialCrypto(randomBytes(32));
let records: Map<string, AppUserDatabaseRecord>;
let created: FakeDb[];
let openDatabase: Mock<(target: DatabaseConnectionTarget) => Db>;
let pools: UserPools;
let appUsers: { getDatabase: Mock; listUsersWithDatabase: Mock };

function settingsOf(user: string, host = 'user-db'): UserDatabaseSettings {
  return { host, port: 5432, name: user, user };
}

function store(user: string, params: { version: number; host?: string }): void {
  records.set(user, {
    settings: settingsOf(user, params.host),
    password: crypto.encrypt(`pw-${user}-${params.version}`),
    version: params.version,
  });
}

function fakeDb(): FakeDb {
  const db: FakeDb = {
    id: created.length + 1,
    query: vi.fn(),
    queryArrays: vi.fn(),
    execute: vi.fn(),
    transaction: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
  };
  created.push(db);
  return db;
}

async function dbOf(user: string): Promise<Db> {
  const lookup: UserDatabaseLookup = await pools.acquire(user);
  if (lookup.status !== 'configured') throw new Error(`${user} is ${lookup.status}`);
  return lookup.database.db;
}

beforeEach(() => {
  vi.resetAllMocks();
  records = new Map<string, AppUserDatabaseRecord>();
  created = [];
  appUsers = {
    getDatabase: vi.fn(async (user: string) => records.get(user) ?? null),
    listUsersWithDatabase: vi.fn(),
  };
  openDatabase = vi.fn((): Db => fakeDb());
  vi.mocked(inspectSchema).mockResolvedValue({ state: 'malva', version: 1 });
  vi.mocked(applyMigrations).mockResolvedValue(undefined);
  pools = new UserPools({
    crypto,
    allowedHosts: [{ host: 'user-db', port: null }],
    appUsers,
    openDatabase,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('UserPools.acquire', () => {
  it('gives two users two different databases with their own settings', async () => {
    store('alice', { version: 1 });
    store('bob', { version: 1 });

    const alice: Db = await dbOf('alice');
    const bob: Db = await dbOf('bob');

    expect(alice).not.toBe(bob);
    expect(await dbOf('alice')).toBe(alice);
    expect(openDatabase.mock.calls).toEqual([
      [{ ...settingsOf('alice'), password: 'pw-alice-1' }],
      [{ ...settingsOf('bob'), password: 'pw-bob-1' }],
    ]);
  });

  it('opens one pool and migrates once under concurrent first requests', async () => {
    store('alice', { version: 1 });
    let release: () => void = (): void => undefined;
    vi.mocked(applyMigrations).mockReturnValue(
      new Promise<void>((resolve: () => void) => {
        release = resolve;
      }),
    );

    const lookups: Promise<Db>[] = [dbOf('alice'), dbOf('alice'), dbOf('alice')];
    await vi.waitFor(() => expect(applyMigrations).toHaveBeenCalled());
    release();
    const result: Db[] = await Promise.all(lookups);

    expect(new Set(result).size).toBe(1);
    expect(openDatabase).toHaveBeenCalledTimes(1);
    expect(applyMigrations).toHaveBeenCalledTimes(1);
    expect(applyMigrations).toHaveBeenCalledWith(created[0], userMigrations);
  });

  it('migrates inside the user’s context, on the user’s database', async () => {
    store('alice', { version: 1 });
    const seen: string[] = [];
    vi.mocked(applyMigrations).mockImplementation(async () => {
      seen.push(`${currentUser()}:${(getDb() as FakeDb).id}`);
    });

    await dbOf('alice');

    expect(seen).toEqual(['alice:1']);
  });

  it('retries the migrations on the next request after they failed', async () => {
    store('alice', { version: 1 });
    vi.mocked(applyMigrations).mockRejectedValueOnce(new Error('ddl failed'));

    await expect(pools.acquire('alice')).rejects.toThrow('ddl failed');
    await dbOf('alice');

    expect(applyMigrations).toHaveBeenCalledTimes(2);
    expect(openDatabase).toHaveBeenCalledTimes(1);
  });

  it('refuses a database that holds other tables, without migrating it', async () => {
    store('alice', { version: 1 });
    vi.mocked(inspectSchema).mockResolvedValue({ state: 'other', version: null });

    await expect(pools.acquire('alice')).rejects.toThrow('not a Malva database');
    expect(applyMigrations).not.toHaveBeenCalled();
  });

  it('answers schema-too-new for a newer Malva schema, without migrating it', async () => {
    store('alice', { version: 1 });
    vi.mocked(inspectSchema).mockResolvedValue({
      state: 'malva',
      version: latestMigrationVersion(userMigrations) + 1,
    });

    expect(await pools.acquire('alice')).toEqual({ status: 'schema-too-new' });
    expect(applyMigrations).not.toHaveBeenCalled();
  });

  it('replaces the pool when the settings version rises, and ends the old one', async () => {
    store('alice', { version: 1 });
    const first: Db = await dbOf('alice');
    store('alice', { version: 2 });

    const second: Db = await dbOf('alice');

    expect(second).not.toBe(first);
    expect(created[0]?.close).toHaveBeenCalledOnce();
    expect(openDatabase.mock.calls[1]?.[0].password).toBe('pw-alice-2');
  });

  it('keeps the newer pool when a request read an older row', async () => {
    store('alice', { version: 2 });
    const newer: Db = await dbOf('alice');
    store('alice', { version: 1 });

    expect(await dbOf('alice')).toBe(newer);
    expect(created[0]?.close).not.toHaveBeenCalled();
  });

  it('ends and drops the pool on invalidate', async () => {
    store('alice', { version: 1 });
    const first: Db = await dbOf('alice');

    pools.invalidate('alice');

    expect(created[0]?.close).toHaveBeenCalledOnce();
    expect(await dbOf('alice')).not.toBe(first);
  });

  it('reports a user without a database as unconfigured', async () => {
    expect(await pools.acquire('carol')).toEqual({ status: 'unconfigured' });
    expect(await pools.databaseStatus('carol')).toBe('unconfigured');
  });

  it('re-checks the allowlist and opens no pool for a host that left it', async () => {
    store('alice', { version: 1, host: 'old-db' });

    expect(await pools.acquire('alice')).toEqual({ status: 'host-not-allowed' });
    expect(await pools.databaseStatus('alice')).toBe('unconfigured');
    expect(openDatabase).not.toHaveBeenCalled();
  });

  it('drops a cached pool once its host is not allowed any more', async () => {
    store('alice', { version: 1 });
    await dbOf('alice');
    store('alice', { version: 1, host: 'old-db' });

    expect(await pools.acquire('alice')).toEqual({ status: 'host-not-allowed' });
    expect(created[0]?.close).toHaveBeenCalledOnce();
  });

  it('reports a configured user without opening a pool', async () => {
    store('alice', { version: 1 });

    expect(await pools.databaseStatus('alice')).toBe('configured');
    expect(openDatabase).not.toHaveBeenCalled();
  });
});

describe('UserPools log lines', () => {
  it('report refused databases and a failed pool end without naming the user', async () => {
    const capture: LogCapture = captureLogs();
    store('canary-user', { version: 1 });
    await dbOf('canary-user');
    created[0]?.close.mockRejectedValue(new Error('end failed'));
    store('canary-user', { version: 2, host: 'old-db' });
    await pools.acquire('canary-user');
    store('canary-user', { version: 3 });
    vi.mocked(inspectSchema).mockResolvedValue({ state: 'malva', version: 999 });
    await pools.acquire('canary-user');

    expect(capture.lines()).toMatchObject([
      { level: 'warn' },
      { level: 'error', err: { message: 'end failed' } },
      { level: 'warn', schemaVersion: 999 },
    ]);
    expect(capture.text()).not.toContain('canary-user');
  });
});

describe('UserPools.acquire on a real database', () => {
  let pglite: PGlite;

  beforeEach(() => {
    vi.mocked(inspectSchema).mockImplementation(actualMigration.inspectSchema);
    vi.mocked(applyMigrations).mockImplementation(actualMigration.applyMigrations);
    pglite = new PGlite();
    openDatabase.mockImplementation((): Db => new PgliteDb(pglite));
  });

  afterEach(async () => {
    if (!pglite.closed) await pglite.close();
  });

  it('creates the Malva tables in an empty database', async () => {
    store('alice', { version: 1 });

    const db: Db = await dbOf('alice');

    expect(await actualMigration.inspectSchema(db)).toEqual({
      state: 'malva',
      version: latestMigrationVersion(userMigrations),
    });
  });

  it('refuses a database with a newer Malva schema and leaves it as it is', async () => {
    await pglite.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ);
      INSERT INTO schema_migrations VALUES (${latestMigrationVersion(userMigrations) + 1}, now());
    `);
    store('alice', { version: 1 });

    expect(await pools.acquire('alice')).toEqual({ status: 'schema-too-new' });
    const tables = await pglite.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    );
    expect(tables.rows).toEqual([{ tablename: 'schema_migrations' }]);
  });

  it('refuses a database holding other tables and creates none', async () => {
    await pglite.exec(`CREATE TABLE konto (id INTEGER PRIMARY KEY)`);
    store('alice', { version: 1 });

    await expect(pools.acquire('alice')).rejects.toThrow('not a Malva database');
    const tables = await pglite.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    );
    expect(tables.rows).toEqual([{ tablename: 'konto' }]);
  });
});

describe('UserPools.listUsersWithDatabase', () => {
  it('lists the users with a database from the app users', async () => {
    appUsers.listUsersWithDatabase.mockResolvedValueOnce(['alice', 'bob']);

    expect(await pools.listUsersWithDatabase()).toEqual(['alice', 'bob']);
  });
});
