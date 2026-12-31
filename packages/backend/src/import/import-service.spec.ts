import { beforeEach, describe, expect, it } from 'vitest';
import type {
  HibiscusContents,
  HibiscusImportResult,
  HibiscusSource,
} from '@malva/shared/contracts/import';
import type { DataSource } from '../config/config';
import { runWithUserContext } from '../db/database';
import type { Db } from '../db/database';
import { createTestDb } from '../db/test-db';
import { beginReconfiguring, endReconfiguring, BusyError } from '../db/activity';
import { seedAccount } from '../repositories/testing/seed';
import { DEFAULT_TAX_SECTIONS } from '../tax/tax-section-defaults';
import { HibiscusSourceError } from './hibiscus-reader';
import type { HibiscusData, HibiscusReader } from './hibiscus-reader';
import { ImportRefusedError, ImportService } from './import-service';
import { konto, umsatz, umsatztyp } from './testing/hibiscus-fixtures';

const USER = 'alice';
const PASSWORD = 'hibiscus-secret-4711';
const SOURCE: HibiscusSource = {
  host: 'hibiscus-db',
  port: 3306,
  name: 'hibiscus',
  user: 'hibiscus',
  password: PASSWORD,
};

const CONTENTS: HibiscusContents = {
  accounts: 2,
  transactions: 3,
  categories: 3,
  taxSections: true,
  taxTags: true,
  settings: true,
};

function sampleData(): HibiscusData {
  return {
    accounts: [konto({ id: 3, saldo: 100.456 }), konto({ id: 8 })],
    categories: [
      // The child comes first: parents are set in a second pass.
      umsatztyp({ id: 12, parent_id: 10, konto_id: 3 }),
      umsatztyp({ id: 10 }),
      umsatztyp({ id: 11, parent_id: 77, konto_id: 99 }),
    ],
    transactions: [
      umsatz({ id: 100, konto_id: 3, umsatztyp_id: 12, zweck: 'a', zweck2: 'b' }),
      umsatz({ id: 205, konto_id: 8, umsatztyp_id: 55, flags: 2 }),
      umsatz({ id: 150, konto_id: 3 }),
    ],
    taxSections: [
      {
        code: 'St-0',
        name: null,
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      },
      {
        code: 'St-XY',
        name: 'Own',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      },
    ],
    taxTags: [
      { category_id: 12, code: 'St-XY' },
      { category_id: 10, code: 'St-0' },
      { category_id: 11, code: 'St-WK' },
    ],
    settings: [
      { user_name: USER, setting_key: 'table-densities', value: '{"categories":"compact"}' },
      { user_name: 'bob', setting_key: 'table-densities', value: '{"categories":"spacious"}' },
    ],
  };
}

/** A reader that serves `data` and records the calls; `onRead` runs before answering. */
class FakeReader implements HibiscusReader {
  reads = 0;
  onRead: () => Promise<void> = async () => undefined;
  failure: Error | null = null;

  constructor(public data: HibiscusData) {}

  async inspect(): Promise<HibiscusContents> {
    if (this.failure !== null) throw this.failure;
    return CONTENTS;
  }

  async read(): Promise<HibiscusData> {
    this.reads += 1;
    await this.onRead();
    if (this.failure !== null) throw this.failure;
    return this.data;
  }
}

let db: Db;
let reader: FakeReader;

function service(dataSource: DataSource = 'local'): ImportService {
  return new ImportService({
    dataSource,
    allowedHosts: [{ host: 'hibiscus-db', port: null }],
    reader,
  });
}

function asUser<T>(fn: () => Promise<T>, user: string = USER): Promise<T> {
  return runWithUserContext({ user, database: db }, fn);
}

async function count(table: string): Promise<number> {
  const rows = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0]?.n ?? -1;
}

async function codes(): Promise<string[]> {
  const rows = await db.query<{ code: string }>('SELECT code FROM tax_sections ORDER BY code');
  return rows.map((row: { code: string }) => row.code);
}

beforeEach(async () => {
  db = await createTestDb();
  reader = new FakeReader(sampleData());
});

describe('ImportService.status', () => {
  it('is available on an empty database', async () => {
    expect(await asUser(() => service().status())).toEqual({ available: true, reason: null });
  });

  it('is not-empty once the database holds an account', async () => {
    await seedAccount(db, {
      holder_name: 'x',
      label: null,
      account_number: '1',
      iban: null,
      bic: null,
      currency: 'EUR',
      balance: null,
      category: null,
      balance_date: null,
      bank_connection_id: null,
      bank_account_number: null,
      bank_subaccount: null,
      type: null,
    });
    expect(await asUser(() => service().status())).toEqual({
      available: false,
      reason: 'not-empty',
    });
  });

  it('is demo-mode with the demo data', async () => {
    expect(await asUser(() => service('demo').status())).toEqual({
      available: false,
      reason: 'demo-mode',
    });
  });
});

describe('ImportService.test', () => {
  it('answers the contents', async () => {
    expect(await asUser(() => service().test(SOURCE))).toEqual({
      ok: true,
      contents: CONTENTS,
      error: null,
    });
  });

  it('answers ok: false with the password masked', async () => {
    reader.failure = new HibiscusSourceError(`Access denied (password ${PASSWORD})`);
    const result = await asUser(() => service().test(SOURCE));
    expect(result.ok).toBe(false);
    expect(result.contents).toBeNull();
    expect(result.error).not.toContain(PASSWORD);
  });

  it('refuses a host off the allowlist in postgres mode', async () => {
    await expect(
      asUser(() => service('postgres').test({ ...SOURCE, host: 'elsewhere' })),
    ).rejects.toMatchObject({ code: 'host-not-allowed' });
  });

  it('refuses the demo data', async () => {
    await expect(asUser(() => service('demo').test(SOURCE))).rejects.toMatchObject({
      code: 'demo-mode',
    });
  });
});

describe('ImportService.importHibiscus', () => {
  it('imports every table, keeping the ids', async () => {
    const result: HibiscusImportResult = await asUser(() => service().importHibiscus(SOURCE));

    expect(result).toEqual({
      accounts: 2,
      transactions: 3,
      categories: 3,
      taxSections: 1,
      taxTags: 2,
      settings: 1,
      // category 11: parent 77 and konto 99; umsatz 205: umsatztyp 55; tag of 11: St-WK is gone.
      skippedReferences: 4,
    });
    expect(await db.query('SELECT id, balance FROM accounts ORDER BY id')).toEqual([
      { id: 3, balance: 100.46 },
      { id: 8, balance: null },
    ]);
    expect(await db.query('SELECT id, parent_id, account_id FROM categories ORDER BY id')).toEqual([
      { id: 10, parent_id: null, account_id: null },
      { id: 11, parent_id: null, account_id: null },
      { id: 12, parent_id: 10, account_id: 3 },
    ]);
    expect(
      await db.query('SELECT id, category_id, purpose, pending FROM transactions ORDER BY id'),
    ).toEqual([
      { id: 100, category_id: 12, purpose: 'ab', pending: false },
      { id: 150, category_id: null, purpose: null, pending: false },
      { id: 205, category_id: null, purpose: null, pending: true },
    ]);
    expect(await codes()).toEqual(['St-0', 'St-XY']);
    expect(await db.query('SELECT category_id, code FROM category_tax_tags ORDER BY 1')).toEqual([
      { category_id: 10, code: 'St-0' },
      { category_id: 12, code: 'St-XY' },
    ]);
    expect(await db.query('SELECT username, key, value FROM settings')).toEqual([
      { username: USER, key: 'table-densities', value: { categories: 'compact' } },
    ]);
  });

  it('moves every sequence past the imported ids', async () => {
    await asUser(() => service().importHibiscus(SOURCE));

    const [account] = await db.query<{ id: number }>(
      `INSERT INTO accounts (holder_name, account_number, currency) VALUES ('x', '1', 'EUR') RETURNING id`,
    );
    const [category] = await db.query<{ id: number }>(
      `INSERT INTO categories (name) VALUES ('x') RETURNING id`,
    );
    const [transaction] = await db.query<{ id: number }>(
      `INSERT INTO transactions (account_id, booking_date, value_date, amount)
       VALUES (3, '2026-01-01', '2026-01-01', 1) RETURNING id`,
    );
    expect(account?.id).toBeGreaterThan(8);
    expect(category?.id).toBeGreaterThan(12);
    expect(transaction?.id).toBeGreaterThan(205);
  });

  it('keeps the seeded tax sections when the source has none', async () => {
    reader.data = { ...sampleData(), taxSections: null };
    const result = await asUser(() => service().importHibiscus(SOURCE));

    expect(result.taxSections).toBe(0);
    expect(await codes()).toEqual(
      ['St-0', ...DEFAULT_TAX_SECTIONS.map((section) => section.code)].sort(),
    );
    // St-WK is a seeded section now, St-XY is not.
    expect(await db.query('SELECT category_id, code FROM category_tax_tags ORDER BY 1')).toEqual([
      { category_id: 10, code: 'St-0' },
      { category_id: 11, code: 'St-WK' },
    ]);
  });

  it('imports a source without hf_* tables', async () => {
    reader.data = { ...sampleData(), taxSections: null, taxTags: null, settings: null };
    const result = await asUser(() => service().importHibiscus(SOURCE));

    expect(result).toMatchObject({ taxSections: 0, taxTags: 0, settings: 0 });
    expect(await count('settings')).toBe(0);
  });

  it('refuses a database that holds data, without reading the source', async () => {
    await db.execute(`INSERT INTO categories (name) VALUES ('mine')`);

    await expect(asUser(() => service().importHibiscus(SOURCE))).rejects.toMatchObject({
      code: 'not-empty',
    });
    expect(reader.reads).toBe(0);
  });

  it('refuses when a write slipped in while the source was read', async () => {
    reader.onRead = async () => {
      await db.execute(`INSERT INTO categories (name) VALUES ('concurrent')`);
    };

    await expect(asUser(() => service().importHibiscus(SOURCE))).rejects.toBeInstanceOf(
      ImportRefusedError,
    );
    expect(await count('accounts')).toBe(0);
    expect(await count('categories')).toBe(1);
  });

  it('refuses the demo data', async () => {
    await expect(asUser(() => service('demo').importHibiscus(SOURCE))).rejects.toMatchObject({
      code: 'demo-mode',
    });
    expect(reader.reads).toBe(0);
  });

  it('checks the allowlist in postgres mode only', async () => {
    const elsewhere: HibiscusSource = { ...SOURCE, host: 'elsewhere' };
    await expect(asUser(() => service('postgres').importHibiscus(elsewhere))).rejects.toMatchObject(
      { code: 'host-not-allowed' },
    );
    expect(reader.reads).toBe(0);

    await expect(asUser(() => service('local').importHibiscus(elsewhere))).resolves.toMatchObject({
      accounts: 2,
    });
  });

  it('writes nothing when an insert fails mid-way', async () => {
    const data: HibiscusData = sampleData();
    reader.data = {
      ...data,
      // 30 February passes the mapping but not Postgres: the transactions insert fails after the
      // accounts and categories went in.
      transactions: [...data.transactions, umsatz({ id: 999, konto_id: 3, datum: '2026-02-30' })],
    };

    await expect(asUser(() => service().importHibiscus(SOURCE))).rejects.toThrow();
    for (const table of [
      'accounts',
      'categories',
      'transactions',
      'category_tax_tags',
      'settings',
    ]) {
      expect(await count(table)).toBe(0);
    }
    expect(await codes()).toEqual(
      ['St-0', ...DEFAULT_TAX_SECTIONS.map((section) => section.code)].sort(),
    );
    expect(await asUser(() => service().status())).toEqual({ available: true, reason: null });
  });

  it('answers source-failed with the password masked when the source fails', async () => {
    reader.failure = new HibiscusSourceError(`Access denied for ${PASSWORD}`);

    const error: unknown = await asUser(() => service().importHibiscus(SOURCE)).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(HibiscusSourceError);
    expect((error as Error).message).not.toContain(PASSWORD);
  });

  it('answers source-failed for a transaction of a missing account', async () => {
    reader.data = { ...sampleData(), transactions: [umsatz({ id: 1, konto_id: 404 })] };

    await expect(asUser(() => service().importHibiscus(SOURCE))).rejects.toBeInstanceOf(
      HibiscusSourceError,
    );
    expect(await count('accounts')).toBe(0);
  });

  it('refuses a second import, also of another user, while one runs', async () => {
    let release: () => void = () => undefined;
    reader.onRead = () =>
      new Promise<void>((resolve: () => void) => {
        release = resolve;
      });
    const imports: ImportService = service();
    const first: Promise<HibiscusImportResult> = asUser(() => imports.importHibiscus(SOURCE));
    // Let the first import reach the read.
    await new Promise((resolve) => setTimeout(resolve, 20));

    await expect(asUser(() => imports.importHibiscus(SOURCE))).rejects.toBeInstanceOf(BusyError);
    await expect(asUser(() => imports.importHibiscus(SOURCE), 'bob')).rejects.toBeInstanceOf(
      BusyError,
    );
    release();
    await expect(first).resolves.toMatchObject({ accounts: 2 });
  });

  it('runs exactly one of two imports two users start at once', async () => {
    const imports: ImportService = service();

    const results = await Promise.allSettled([
      asUser(() => imports.importHibiscus(SOURCE), 'alice'),
      asUser(() => imports.importHibiscus(SOURCE), 'bob'),
    ]);

    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
    expect(results[1]).toMatchObject({ reason: expect.any(BusyError) });
    expect(reader.reads).toBe(1);
    expect(await count('accounts')).toBe(2);
    // The finished import freed the slot: now the data refuses the next one, not `busy`.
    await expect(asUser(() => imports.importHibiscus(SOURCE), 'bob')).rejects.toBeInstanceOf(
      ImportRefusedError,
    );
  });

  it('refuses while the database is being reconfigured', async () => {
    beginReconfiguring();
    try {
      await expect(asUser(() => service().importHibiscus(SOURCE))).rejects.toBeInstanceOf(
        BusyError,
      );
    } finally {
      endReconfiguring();
    }
  });

  it('takes the settings of the only user when none are the current user’s', async () => {
    reader.data = {
      ...sampleData(),
      settings: [
        { user_name: 'lars', setting_key: 'table-densities', value: '{"categories":"normal"}' },
      ],
    };

    const result = await asUser(() => service().importHibiscus(SOURCE));
    expect(result.settings).toBe(1);
    expect(await db.query('SELECT value FROM settings')).toEqual([
      { value: { categories: 'normal' } },
    ]);
  });
});
