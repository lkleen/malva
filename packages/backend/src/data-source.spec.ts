import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppUser } from '@malva/shared/contracts/user';
import type { TransactionRow, TransactionsResponse } from '@malva/shared/contracts/transactions';
import type { Config, DemoConfig, LocalConfig } from './config/config';
import { createDataSource } from './data-source';
import type { DataSourceParts } from './data-source';
import { runWithUserContext } from './db/database';
import type { FinanceDatabaseLookup } from './db/finance-database';
import { LocalFinanceDatabase } from './db/local-finance-database';
import { DEMO_DATA_FILE_NAME, encodeDemoDataset } from './demo/demo-dataset';
import type { DemoDataset } from './demo/demo-dataset';
import { DemoFinanceDatabase } from './demo/demo-finance-database';
import { demoDatePresets } from './demo/demo-date-presets';
import { captureLogs } from './logging/testing/capture-logs.fixture';
import type { LogCapture } from './logging/testing/capture-logs.fixture';
import { DATE_PRESETS_SETTING_KEY } from './settings/date-presets';

const OWNER = 'alice@example.com';

const COMMON = {
  LOG_LEVEL: 'silent',
  PORT: 3000,
  AUTH_HEADER_USER: 'X-Forwarded-User',
  INTERNAL_PROXY_SECRET: 'secret',
  INITIAL_OWNER: OWNER,
} as const;

const demoConfig: DemoConfig = {
  ...COMMON,
  DATA_SOURCE: 'demo',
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

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

function create(config: Config): Promise<DataSourceParts> {
  return createDataSource({ config, demoDataPath });
}

/** Runs `fn` as `user` on the data source's finance database. */
async function asUser<T>(parts: DataSourceParts, user: string, fn: () => Promise<T>): Promise<T> {
  const lookup: FinanceDatabaseLookup = await parts.financeDatabase.acquire();
  if (lookup.status !== 'configured') throw new Error(`The database is ${lookup.status}`);
  return runWithUserContext({ user, database: lookup.database.db }, fn);
}

/** Local/demo mode: `INITIAL_OWNER` is the owner, nobody else exists and nothing can change. */
async function expectFixedOwner(parts: DataSourceParts): Promise<void> {
  const { appUsers, databaseConnection } = parts.repositories;
  const owner: AppUser = { username: OWNER, role: 'owner', requestedAt: null };
  expect(await appUsers.find(OWNER)).toEqual(owner);
  expect(await appUsers.find('bob@example.com')).toBeNull();
  expect(await appUsers.list()).toEqual([owner]);
  await expect(appUsers.requestAccess('bob@example.com')).rejects.toThrow('cannot be managed');
  await expect(appUsers.setRole(OWNER, 'viewer')).rejects.toThrow('cannot be managed');
  await expect(appUsers.remove(OWNER)).rejects.toThrow('cannot be managed');
  expect(await databaseConnection.get()).toBeNull();
  await expect(
    databaseConnection.save({
      settings: { host: 'h', port: 5432, name: 'n', user: 'u' },
      password: { ciphertext: Buffer.alloc(1), iv: Buffer.alloc(1), tag: Buffer.alloc(1) },
      savedBy: OWNER,
    }),
  ).rejects.toThrow('can be saved');
}

describe('createDataSource with the demo data', () => {
  let parts: DataSourceParts;

  beforeAll(async () => {
    parts = await create(demoConfig);
  });

  it('builds the in-memory database from the data file', async () => {
    expect(parts.financeDatabase).toBeInstanceOf(DemoFinanceDatabase);
    expect(parts.allowedDbHosts).toEqual([]);
    const response: TransactionsResponse = await asUser(parts, 'alice@example.com', () =>
      parts.repositories.transactions.list(),
    );
    expect(response.rows).toHaveLength(3);
    expect(await parts.financeDatabase.status()).toBe('configured');
  });

  it('starts the owner on a date range that holds data', async () => {
    expect(
      await asUser(parts, OWNER, () => parts.repositories.settings.get(DATE_PRESETS_SETTING_KEY)),
    ).toEqual(demoDatePresets(dataset.generatedAt));
  });

  it('logs that changes stay in memory', async () => {
    const capture: LogCapture = captureLogs();

    await create(demoConfig);

    expect(capture.lines()).toContainEqual(
      expect.objectContaining({
        level: 'info',
        msg: 'Demo data: changes stay in memory and are lost on restart',
      }),
    );
  });

  it('has one fixed owner and no database connection to manage', async () => {
    await expectFixedOwner(parts);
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
    LOCAL_DB_DIR: dbDir,
    CREDENTIALS_KEY: Buffer.alloc(32, 7),
  });

  it('opens the folder, migrates it and keeps the data across restarts', async () => {
    const dbDir: string = join(directory, 'local-db');
    const first: DataSourceParts = await create(localConfig(dbDir));

    expect(first.financeDatabase).toBeInstanceOf(LocalFinanceDatabase);
    expect(first.allowedDbHosts).toEqual([]);
    expect(await first.financeDatabase.status()).toBe('configured');
    await asUser(first, 'alice@example.com', () =>
      first.repositories.settings.put({ key: DATE_PRESETS_SETTING_KEY, value: [] }),
    );
    const lookup: FinanceDatabaseLookup = await first.financeDatabase.acquire();
    if (lookup.status !== 'configured') throw new Error(`The database is ${lookup.status}`);
    await lookup.database.db.close();

    const second: DataSourceParts = await create(localConfig(dbDir));

    expect(
      await asUser(second, 'alice@example.com', () =>
        second.repositories.settings.get(DATE_PRESETS_SETTING_KEY),
      ),
    ).toEqual([]);
  }, 90_000); // Opens a PGlite folder twice: ~1 s alone, but over 30 s seen while the frontend and
  // backend suites run in parallel.

  it('has one fixed owner and no database connection to manage', async () => {
    const parts: DataSourceParts = await create(localConfig(join(directory, 'local-db-2')));

    await expectFixedOwner(parts);
    await expect(
      parts.testDatabase({ host: 'h', port: 5432, name: 'n', user: 'u', password: 'p' }),
    ).rejects.toThrow('local mode');
  });
});
