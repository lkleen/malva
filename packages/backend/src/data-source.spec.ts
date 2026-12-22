import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import type { TransactionRow, TransactionsResponse } from '@malva/shared/contracts/transactions';
import type { Config, DemoConfig, LocalConfig } from './config/config';
import { createDataSource } from './data-source';
import type { DataSourceParts } from './data-source';
import { runWithUserContext } from './db/database';
import { LocalUserDatabases } from './db/local-user-databases';
import type { UserDatabaseLookup } from './db/user-databases';
import { DEMO_DATA_FILE_NAME, encodeDemoDataset } from './demo/demo-dataset';
import type { DemoDataset } from './demo/demo-dataset';
import { DemoUserDatabases } from './demo/demo-user-databases';
import { demoDatePresets } from './demo/demo-date-presets';
import { DATE_PRESETS_SETTING_KEY } from './settings/date-presets';

const COMMON = {
  PORT: 3000,
  AUTH_HEADER_USER: 'X-Forwarded-User',
  INTERNAL_PROXY_SECRET: 'secret',
} as const;

const demoConfig: DemoConfig = {
  ...COMMON,
  DATA_SOURCE: 'demo',
  ALLOWED_USERS: ['alice@example.com', 'bob@example.com'],
};

function transaction(id: number, booking_date: string): TransactionRow {
  return {
    id,
    account_id: 1,
    booking_date,
    value_date: booking_date,
    amount: -10 * id,
    balance: null,
    counterparty_name: `Shop ${id}`,
    counterparty_name2: null,
    counterparty_account: null,
    counterparty_bank_code: null,
    purpose: null,
    booking_text: null,
    transaction_code: null,
    end_to_end_id: null,
    purpose_code: null,
    customer_reference: null,
    mandate_id: null,
    creditor_id: null,
    comment: null,
    category_id: null,
    pending: false,
    bank_reference: null,
  };
}

/** A small demo dataset: one account and three transactions. */
const dataset: DemoDataset = {
  generatedAt: '2026-11-30',
  accounts: [
    {
      id: 1,
      holder_name: 'Demo',
      label: 'Giro',
      account_number: '1234567890',
      iban: 'DE00123456781234567890',
      bic: null,
      currency: 'EUR',
      balance: 100,
      category: null,
      balance_date: null,
      bank_connection_id: null,
      bank_account_number: null,
      bank_subaccount: null,
      type: null,
    },
  ],
  categories: [],
  transactions: [
    transaction(1, '2026-11-01'),
    transaction(2, '2026-11-15'),
    transaction(3, '2026-11-30'),
  ],
  taxTags: [],
};

let directory: string;
let demoDataPath: string;

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'malva-data-source-'));
  demoDataPath = join(directory, DEMO_DATA_FILE_NAME);
  writeFileSync(demoDataPath, encodeDemoDataset(dataset));
});

// Before every test: `restoreMocks` undoes spies between tests.
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation((): void => undefined);
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function create(config: Config): Promise<DataSourceParts> {
  return createDataSource({ config, demoDataPath });
}

/** Runs `fn` as `user`, on the database the data source gives that user. */
async function asUser<T>(parts: DataSourceParts, user: string, fn: () => Promise<T>): Promise<T> {
  const lookup: UserDatabaseLookup = await parts.databases.acquire(user);
  if (lookup.status !== 'configured') throw new Error(`${user} is ${lookup.status}`);
  return runWithUserContext({ user, database: lookup.database.db }, fn);
}

describe('createDataSource with the demo data', () => {
  let parts: DataSourceParts;

  beforeAll(async () => {
    parts = await create(demoConfig);
  });

  it('builds the in-memory database from the data file', async () => {
    expect(parts.databases).toBeInstanceOf(DemoUserDatabases);
    expect(parts.allowedDbHosts).toEqual([]);
    const response: TransactionsResponse = await asUser(parts, 'alice@example.com', () =>
      parts.repositories.transactions.list(),
    );
    expect(response.rows).toHaveLength(3);
    expect(await parts.databases.databaseStatus('alice@example.com')).toBe('configured');
  });

  it('starts every allowed user on a date range that holds data', async () => {
    for (const user of demoConfig.ALLOWED_USERS) {
      expect(
        await asUser(parts, user, () => parts.repositories.settings.get(DATE_PRESETS_SETTING_KEY)),
      ).toEqual(demoDatePresets(dataset.generatedAt));
    }
  });

  it('logs that changes stay in memory', async () => {
    const log: MockInstance<typeof console.log> = vi
      .spyOn(console, 'log')
      .mockImplementation((): void => undefined);

    await create(demoConfig);

    expect(log).toHaveBeenCalledWith(expect.stringContaining('Demo data: changes stay in memory'));
  });

  it('has no app users and tests no database connection', async () => {
    expect(await parts.repositories.appUsers.getDatabase('alice@example.com')).toBeNull();
    await expect(
      parts.testDatabase({ host: 'h', port: 5432, name: 'n', user: 'u', password: 'p' }),
    ).rejects.toThrow('demo data');
  });

  it('throws when the data file is missing', async () => {
    await expect(
      createDataSource({ config: demoConfig, demoDataPath: join(directory, 'missing.json.gz') }),
    ).rejects.toThrow();
  });
});

describe('createDataSource with the local database', () => {
  const localConfig = (dbDir: string): LocalConfig => ({
    ...COMMON,
    DATA_SOURCE: 'local',
    ALLOWED_USERS: ['alice@example.com'],
    LOCAL_DB_DIR: dbDir,
    CREDENTIALS_KEY: Buffer.alloc(32, 7),
  });

  it('opens the folder, migrates it and keeps the data across restarts', async () => {
    const dbDir: string = join(directory, 'local-db');
    const first: DataSourceParts = await create(localConfig(dbDir));

    expect(first.databases).toBeInstanceOf(LocalUserDatabases);
    expect(first.allowedDbHosts).toEqual([]);
    expect(await first.databases.databaseStatus('alice@example.com')).toBe('configured');
    expect(await first.databases.databaseStatus('bob@example.com')).toBe('unconfigured');
    await asUser(first, 'alice@example.com', () =>
      first.repositories.settings.put({ key: DATE_PRESETS_SETTING_KEY, value: [] }),
    );
    const lookup: UserDatabaseLookup = await first.databases.acquire('alice@example.com');
    if (lookup.status !== 'configured') throw new Error(`alice is ${lookup.status}`);
    await lookup.database.db.close();

    const second: DataSourceParts = await create(localConfig(dbDir));

    expect(
      await asUser(second, 'alice@example.com', () =>
        second.repositories.settings.get(DATE_PRESETS_SETTING_KEY),
      ),
    ).toEqual([]);
  }, 30_000); // Opens a PGlite folder twice; slow while the other suites run in parallel.

  it('has no app users and tests no database connection', async () => {
    const parts: DataSourceParts = await create(localConfig(join(directory, 'local-db-2')));

    expect(await parts.repositories.appUsers.getDatabase('alice@example.com')).toBeNull();
    await expect(
      parts.testDatabase({ host: 'h', port: 5432, name: 'n', user: 'u', password: 'p' }),
    ).rejects.toThrow('local mode');
  });

  it('refuses more than one allowed user', async () => {
    await expect(
      create({ ...localConfig(join(directory, 'local-db-3')), ALLOWED_USERS: ['a', 'b'] }),
    ).rejects.toThrow('exactly one ALLOWED_USERS');
  });
});
