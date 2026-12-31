import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { DatabaseConnectionSettings } from '@malva/shared/contracts/user';

vi.mock('./migrations/migration', async (importOriginal) => {
  const actual: typeof import('./migrations/migration') = await importOriginal();
  return { ...actual, applyMigrations: vi.fn(), inspectSchema: vi.fn() };
});

import { captureLogs } from '../logging/testing/capture-logs.fixture';
import type { LogCapture } from '../logging/testing/capture-logs.fixture';
import type { DatabaseConnectionRecord } from '../repositories/database-connection';
import type { DatabaseConnectionTarget } from './connection';
import { CredentialCrypto } from './credential-crypto';
import { currentUser, getDb, PgliteDb } from './database';
import type { Db } from './database';
import { applyMigrations, inspectSchema, latestMigrationVersion } from './migrations/migration';
import { userMigrations } from './migrations/user';
import { PostgresFinanceDatabase } from './postgres-finance-database';
import type { FinanceDatabaseLookup } from './finance-database';

let actualMigration: typeof import('./migrations/migration');

beforeAll(async () => {
  actualMigration = await vi.importActual('./migrations/migration');
});

/** A stand-in for a pool; `id` tells them apart, `close` is the pool's `end`. */
interface FakeDb extends Db {
  readonly id: number;
  readonly close: Mock<() => Promise<void>>;
}

const crypto: CredentialCrypto = new CredentialCrypto(randomBytes(32));
let record: DatabaseConnectionRecord | null;
let created: FakeDb[];
let openDatabase: Mock<(target: DatabaseConnectionTarget) => Db>;
let database: PostgresFinanceDatabase;
let getConnection: Mock<() => Promise<DatabaseConnectionRecord | null>>;

function settingsOf(host = 'finance-db'): DatabaseConnectionSettings {
  return { host, port: 5432, name: 'finance', user: 'canary-user' };
}

function store(params: { version: number; host?: string }): void {
  record = {
    settings: settingsOf(params.host),
    password: crypto.encrypt(`pw-${params.version}`),
    version: params.version,
  };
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

async function acquireDb(): Promise<Db> {
  const lookup: FinanceDatabaseLookup = await database.acquire();
  if (lookup.status !== 'configured') throw new Error(`The database is ${lookup.status}`);
  return lookup.database.db;
}

beforeEach(() => {
  vi.resetAllMocks();
  record = null;
  created = [];
  getConnection = vi.fn(async (): Promise<DatabaseConnectionRecord | null> => record);
  openDatabase = vi.fn((): Db => fakeDb());
  vi.mocked(inspectSchema).mockResolvedValue({ state: 'malva', version: 1 });
  vi.mocked(applyMigrations).mockResolvedValue(undefined);
  database = new PostgresFinanceDatabase({
    crypto,
    allowedHosts: [{ host: 'finance-db', port: null }],
    databaseConnection: { get: () => getConnection() },
    openDatabase,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PostgresFinanceDatabase.acquire', () => {
  it('opens the stored connection once and keeps the pool', async () => {
    store({ version: 1 });

    const db: Db = await acquireDb();

    expect(await acquireDb()).toBe(db);
    expect(openDatabase.mock.calls).toEqual([[{ ...settingsOf(), password: 'pw-1' }]]);
  });

  it('opens one pool and migrates once under concurrent first requests', async () => {
    store({ version: 1 });
    let release: () => void = (): void => undefined;
    vi.mocked(applyMigrations).mockReturnValue(
      new Promise<void>((resolve: () => void) => {
        release = resolve;
      }),
    );

    const lookups: Promise<Db>[] = [acquireDb(), acquireDb(), acquireDb()];
    await vi.waitFor(() => expect(applyMigrations).toHaveBeenCalled());
    release();
    const result: Db[] = await Promise.all(lookups);

    expect(new Set(result).size).toBe(1);
    expect(openDatabase).toHaveBeenCalledTimes(1);
    expect(applyMigrations).toHaveBeenCalledTimes(1);
    expect(applyMigrations).toHaveBeenCalledWith(created[0], userMigrations);
  });

  it('migrates on the opened database, for no user in particular', async () => {
    store({ version: 1 });
    const seen: number[] = [];
    vi.mocked(applyMigrations).mockImplementation(async () => {
      expect(() => currentUser()).toThrow('no signed-in user');
      seen.push((getDb() as FakeDb).id);
    });

    await acquireDb();

    expect(seen).toEqual([1]);
  });

  it('retries the migrations on the next request after they failed', async () => {
    store({ version: 1 });
    vi.mocked(applyMigrations).mockRejectedValueOnce(new Error('ddl failed'));

    await expect(database.acquire()).rejects.toThrow('ddl failed');
    await acquireDb();

    expect(applyMigrations).toHaveBeenCalledTimes(2);
    expect(openDatabase).toHaveBeenCalledTimes(1);
  });

  it('refuses a database that holds other tables, without migrating it', async () => {
    store({ version: 1 });
    vi.mocked(inspectSchema).mockResolvedValue({ state: 'other', version: null });

    await expect(database.acquire()).rejects.toThrow('not a Malva database');
    expect(applyMigrations).not.toHaveBeenCalled();
  });

  it('answers schema-too-new for a newer Malva schema, without migrating it', async () => {
    store({ version: 1 });
    vi.mocked(inspectSchema).mockResolvedValue({
      state: 'malva',
      version: latestMigrationVersion(userMigrations) + 1,
    });

    expect(await database.acquire()).toEqual({ status: 'schema-too-new' });
    expect(applyMigrations).not.toHaveBeenCalled();
  });

  it('replaces the pool when the settings version rises, and ends the old one', async () => {
    store({ version: 1 });
    const first: Db = await acquireDb();
    store({ version: 2 });

    const second: Db = await acquireDb();

    expect(second).not.toBe(first);
    expect(created[0]?.close).toHaveBeenCalledOnce();
    expect(openDatabase.mock.calls[1]?.[0].password).toBe('pw-2');
  });

  it('keeps the newer pool when a request read an older row', async () => {
    store({ version: 2 });
    const newer: Db = await acquireDb();
    store({ version: 1 });

    expect(await acquireDb()).toBe(newer);
    expect(created[0]?.close).not.toHaveBeenCalled();
  });

  it('ends and drops the pool on invalidate', async () => {
    store({ version: 1 });
    const first: Db = await acquireDb();

    database.invalidate();

    expect(created[0]?.close).toHaveBeenCalledOnce();
    expect(await acquireDb()).not.toBe(first);
  });

  it('reads again when the connection was replaced during the read', async () => {
    store({ version: 1 });
    const stale: DatabaseConnectionRecord | null = record;
    let release: () => void = (): void => undefined;
    getConnection.mockImplementationOnce(
      () =>
        new Promise<DatabaseConnectionRecord | null>((resolve) => {
          release = (): void => resolve(stale);
        }),
    );

    const lookup: Promise<Db> = acquireDb();
    store({ version: 2 });
    database.invalidate();
    release();
    await lookup;

    // The old database is never opened again.
    expect(openDatabase.mock.calls.map(([target]) => target.password)).toEqual(['pw-2']);
  });

  it('reports unconfigured while no connection is stored', async () => {
    expect(await database.acquire()).toEqual({ status: 'unconfigured' });
    expect(await database.status()).toBe('unconfigured');
  });

  it('re-checks the allowlist and opens no pool for a host that left it', async () => {
    store({ version: 1, host: 'old-db' });

    expect(await database.acquire()).toEqual({ status: 'host-not-allowed' });
    expect(await database.status()).toBe('unconfigured');
    expect(openDatabase).not.toHaveBeenCalled();
  });

  it('drops a cached pool once its host is not allowed any more', async () => {
    store({ version: 1 });
    await acquireDb();
    store({ version: 1, host: 'old-db' });

    expect(await database.acquire()).toEqual({ status: 'host-not-allowed' });
    expect(created[0]?.close).toHaveBeenCalledOnce();
  });

  it('reports configured without opening a pool', async () => {
    store({ version: 1 });

    expect(await database.status()).toBe('configured');
    expect(openDatabase).not.toHaveBeenCalled();
  });
});

describe('PostgresFinanceDatabase log lines', () => {
  it('report a refused database and a failed pool end without its settings', async () => {
    const capture: LogCapture = captureLogs();
    store({ version: 1 });
    await acquireDb();
    created[0]?.close.mockRejectedValue(new Error('end failed'));
    store({ version: 2, host: 'old-db' });
    await database.acquire();
    store({ version: 3 });
    vi.mocked(inspectSchema).mockResolvedValue({ state: 'malva', version: 999 });
    await database.acquire();

    expect(capture.lines()).toMatchObject([
      { level: 'warn' },
      { level: 'error', err: { message: 'end failed' } },
      { level: 'warn', schemaVersion: 999 },
    ]);
    expect(capture.text()).not.toContain('canary-user');
  });
});

describe('PostgresFinanceDatabase.acquire on a real database', () => {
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
    store({ version: 1 });

    const db: Db = await acquireDb();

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
    store({ version: 1 });

    expect(await database.acquire()).toEqual({ status: 'schema-too-new' });
    const tables = await pglite.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    );
    expect(tables.rows).toEqual([{ tablename: 'schema_migrations' }]);
  });

  it('refuses a database holding other tables and creates none', async () => {
    await pglite.exec(`CREATE TABLE konto (id INTEGER PRIMARY KEY)`);
    store({ version: 1 });

    await expect(database.acquire()).rejects.toThrow('not a Malva database');
    const tables = await pglite.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    );
    expect(tables.rows).toEqual([{ tablename: 'konto' }]);
  });
});
