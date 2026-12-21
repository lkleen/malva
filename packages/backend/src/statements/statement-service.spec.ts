import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  StatementFile,
  StatementImportResult,
  StatementPreviewResponse,
} from '@malva/shared/contracts/statements';
import type { DataSource } from '../config/config';
import { runWithUserContext } from '../db/database';
import type { Db } from '../db/database';
import { createTestDb } from '../db/test-db';
import { beginReconfiguring, endReconfiguring, UserBusyError } from '../db/user-activity';
import { StatementError } from './statement';
import type { ParsedStatement } from './statement';
import { StatementService } from './statement-service';
import { entry, statement, TEST_IBAN } from './testing/parsed-statements';

const USER: string = 'alice';

let db: Db;
/** What the fake parser returns per file name. */
let parsed: Map<string, ParsedStatement[]>;

function service(dataSource: DataSource = 'local'): StatementService {
  return new StatementService({
    dataSource,
    parse: (file: StatementFile): ParsedStatement[] => {
      const statements: ParsedStatement[] | undefined = parsed.get(file.name);
      if (statements === undefined) throw new Error(`No statements for ${file.name}`);
      return statements;
    },
  });
}

function asUser<T>(fn: () => Promise<T>): Promise<T> {
  return runWithUserContext({ user: USER, database: db }, fn);
}

function file(name: string, statements: ParsedStatement[]): StatementFile {
  parsed.set(name, statements);
  return { name, xml: '<Document/>' };
}

async function seedAccount(iban: string): Promise<number> {
  const rows: { id: number }[] = await db.query<{ id: number }>(
    `INSERT INTO accounts (holder_name, account_number, iban, currency)
     VALUES ('Erika', '1', $1, 'EUR') RETURNING id`,
    [iban],
  );
  const id: number | undefined = rows[0]?.id;
  if (id === undefined) throw new Error('no account id');
  return id;
}

async function transactionCount(): Promise<number> {
  const rows: { n: number }[] = await db.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM transactions',
  );
  return rows[0]?.n ?? -1;
}

beforeEach(async () => {
  db = await createTestDb();
  parsed = new Map<string, ParsedStatement[]>();
});

afterEach(async () => {
  await db.close();
});

const MARCH: ParsedStatement = statement({
  entries: [
    entry({ bank_reference: 'REF-1' }),
    entry({ bank_reference: 'REF-2', booking_date: '2026-03-05', amount: 2500 }),
  ],
  closingBalance: { amount: 1000, date: '2026-03-31' },
});

describe('StatementService.importFiles', () => {
  it('creates the account of an unknown IBAN once and stores the bookings', async () => {
    const second: ParsedStatement = statement({
      from: '2026-04-01',
      to: '2026-04-30',
      entries: [entry({ bank_reference: 'REF-3', booking_date: '2026-04-02' })],
    });
    const result: StatementImportResult = await asUser(() =>
      service().importFiles([file('march.xml', [MARCH]), file('april.xml', [second])]),
    );
    expect(result.createdAccounts).toBe(1);
    expect(result.statements.map((s) => [s.file, s.account, s.new])).toEqual([
      ['march.xml', { kind: 'create' }, 2],
      ['april.xml', { kind: 'create' }, 1],
    ]);
    const accounts: Record<string, unknown>[] = await db.query(
      `SELECT holder_name, label, account_number, iban, bic, currency, balance, balance_date, category
       FROM accounts`,
    );
    expect(accounts).toEqual([
      {
        holder_name: 'Erika Mustermann',
        label: null,
        account_number: TEST_IBAN,
        iban: TEST_IBAN,
        bic: 'TESTDEFFXXX',
        currency: 'EUR',
        balance: 1000,
        balance_date: '2026-03-31',
        category: null,
      },
    ]);
    expect(await transactionCount()).toBe(3);
  });

  it('stores nothing new on a re-import', async () => {
    await asUser(() => service().importFiles([file('march.xml', [MARCH])]));
    const result: StatementImportResult = await asUser(() =>
      service().importFiles([file('march.xml', [MARCH])]),
    );
    expect(result.createdAccounts).toBe(0);
    expect(result.statements[0]).toMatchObject({ entries: 2, new: 0, duplicates: 2 });
    expect(result.statements[0]?.account.kind).toBe('existing');
    expect(await transactionCount()).toBe(2);
  });

  it('recognises a Hibiscus-style row without bank reference and with another purpose', async () => {
    const accountId: number = await seedAccount('de02 1203 0000 0000 2020 51');
    await db.execute(
      `INSERT INTO transactions (account_id, booking_date, value_date, amount, counterparty_account, purpose)
       VALUES ($1, '2026-03-02', '2026-03-02', -12.50, 'DE89 3704 0044 0532 0130 00', 'EREF+X SVWZ+Bread')`,
      [accountId],
    );
    const result: StatementImportResult = await asUser(() =>
      service().importFiles([file('march.xml', [MARCH])]),
    );
    expect(result.statements[0]).toMatchObject({
      account: { kind: 'existing', id: accountId },
      new: 1,
      duplicates: 1,
    });
    expect(await transactionCount()).toBe(2);
  });

  it('inserts the second of two identical bookings stored only once', async () => {
    const accountId: number = await seedAccount(TEST_IBAN);
    await db.execute(
      `INSERT INTO transactions (account_id, booking_date, value_date, amount, counterparty_account)
       VALUES ($1, '2026-03-02', '2026-03-02', -12.50, 'DE89370400440532013000')`,
      [accountId],
    );
    const result: StatementImportResult = await asUser(() =>
      service().importFiles([file('march.xml', [statement({ entries: [entry(), entry()] })])]),
    );
    expect(result.statements[0]).toMatchObject({ entries: 2, new: 1, duplicates: 1 });
    expect(await transactionCount()).toBe(2);
  });

  it('replaces the pending bookings with those of the next report', async () => {
    const report: (pending: ParsedStatement['entries']) => ParsedStatement = (pending) =>
      statement({ kind: 'report', from: '2026-03-05', to: '2026-03-06', entries: pending });
    await asUser(() =>
      service().importFiles([
        file('day1.xml', [
          report([entry({ pending: true, booking_date: '2026-03-06', amount: -7 })]),
        ]),
      ]),
    );
    const result: StatementImportResult = await asUser(() =>
      service().importFiles([
        file('day2.xml', [
          report([
            entry({ booking_date: '2026-03-06', amount: -7, bank_reference: 'REF-9' }),
            entry({ pending: true, booking_date: '2026-03-06', amount: -8 }),
          ]),
        ]),
      ]),
    );
    expect(result.statements[0]).toMatchObject({ entries: 1, new: 1, pending: 1 });
    const rows: { amount: number; pending: boolean }[] = await db.query(
      'SELECT amount, pending FROM transactions ORDER BY amount',
    );
    expect(rows).toEqual([
      { amount: -8, pending: true },
      { amount: -7, pending: false },
    ]);
  });

  it('moves the balance only forward', async () => {
    const accountId: number = await seedAccount(TEST_IBAN);
    await asUser(() =>
      service().importFiles([
        file('new.xml', [statement({ closingBalance: { amount: 200, date: '2026-04-30' } })]),
        file('old.xml', [statement({ closingBalance: { amount: 100, date: '2026-03-31' } })]),
      ]),
    );
    const rows: { balance: number; balance_date: string }[] = await db.query(
      'SELECT balance, balance_date FROM accounts WHERE id = $1',
      [accountId],
    );
    expect(rows).toEqual([{ balance: 200, balance_date: '2026-04-30' }]);
  });

  it('refuses an IBAN several accounts have, and writes nothing', async () => {
    await seedAccount(TEST_IBAN);
    await seedAccount('DE02 1203 0000 0000 2020 51');
    const error: unknown = await asUser(() =>
      service().importFiles([file('march.xml', [MARCH])]),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StatementError);
    expect(error).toMatchObject({ code: 'ambiguous-account', file: 'march.xml' });
    expect(await transactionCount()).toBe(0);
  });

  it('rolls everything back when a later statement fails', async () => {
    await seedAccount('DE11111111111111111111');
    await seedAccount('DE11111111111111111111');
    const other: ParsedStatement = statement({
      account: { ...MARCH.account, iban: 'DE11111111111111111111' },
    });
    await expect(
      asUser(() => service().importFiles([file('a.xml', [MARCH]), file('b.xml', [other])])),
    ).rejects.toThrow(StatementError);
    expect(await transactionCount()).toBe(0);
    const accounts: { n: number }[] = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM accounts',
    );
    expect(accounts).toEqual([{ n: 2 }]);
  });

  it('refuses the demo data', async () => {
    await expect(
      asUser(() => service('demo').importFiles([file('march.xml', [MARCH])])),
    ).rejects.toMatchObject({ code: 'demo-mode', file: null });
  });

  it('is busy while the user reconfigures', async () => {
    beginReconfiguring(USER);
    try {
      await expect(
        asUser(() => service().importFiles([file('march.xml', [MARCH])])),
      ).rejects.toThrow(UserBusyError);
    } finally {
      endReconfiguring(USER);
    }
  });

  it('stores each booking once when the same file is imported twice concurrently', async () => {
    // The table lock serialises the two transactions (PGlite's single connection does too).
    const results: StatementImportResult[] = await Promise.all([
      asUser(() => service().importFiles([file('march.xml', [MARCH])])),
      asUser(() => service().importFiles([file('march.xml', [MARCH])])),
    ]);
    expect(results.map((r) => r.statements[0]?.new).sort()).toEqual([0, 2]);
    expect(results.map((r) => r.createdAccounts).sort()).toEqual([0, 1]);
    expect(await transactionCount()).toBe(2);
  });
});

describe('StatementService.preview', () => {
  it('counts bookings shared by overlapping statements once, and persists nothing', async () => {
    const accountId: number = await seedAccount(TEST_IBAN);
    const overlapping: ParsedStatement = statement({
      from: '2026-03-05',
      to: '2026-04-30',
      entries: [
        entry({ bank_reference: 'REF-2', booking_date: '2026-03-05', amount: 2500 }),
        entry({ bank_reference: 'REF-3', booking_date: '2026-04-02' }),
      ],
      closingBalance: { amount: 500, date: '2026-04-30' },
    });
    const response: StatementPreviewResponse = await asUser(() =>
      service().preview([file('march.xml', [MARCH]), file('march-april.xml', [overlapping])]),
    );
    expect(response.statements.map((s) => [s.account, s.new, s.duplicates])).toEqual([
      [{ kind: 'existing', id: accountId }, 2, 0],
      [{ kind: 'existing', id: accountId }, 1, 1],
    ]);
    expect(await transactionCount()).toBe(0);
    const balances: { balance: number | null; balance_date: string | null }[] = await db.query(
      'SELECT balance, balance_date FROM accounts',
    );
    expect(balances).toEqual([{ balance: null, balance_date: null }]);
  });

  it('counts overlapping statements of a new IBAN once and creates no account', async () => {
    const overlapping: ParsedStatement = statement({ entries: [...MARCH.entries] });
    const response: StatementPreviewResponse = await asUser(() =>
      service().preview([file('a.xml', [MARCH]), file('b.xml', [overlapping])]),
    );
    expect(response.statements.map((s) => [s.account, s.new, s.duplicates])).toEqual([
      [{ kind: 'create' }, 2, 0],
      [{ kind: 'create' }, 0, 2],
    ]);
    const accounts: { n: number }[] = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM accounts',
    );
    expect(accounts).toEqual([{ n: 0 }]);
  });

  it('reports an account to create with every booked entry new, and writes nothing', async () => {
    const response: StatementPreviewResponse = await asUser(() =>
      service().preview([
        file('march.xml', [statement({ entries: [...MARCH.entries, entry({ pending: true })] })]),
      ]),
    );
    expect(response.statements).toEqual([
      {
        file: 'march.xml',
        iban: TEST_IBAN,
        account: { kind: 'create' },
        kind: 'statement',
        from: '2026-03-01',
        to: '2026-03-31',
        entries: 2,
        new: 2,
        duplicates: 0,
        pending: 1,
      },
    ]);
    const accounts: { n: number }[] = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM accounts',
    );
    expect(accounts).toEqual([{ n: 0 }]);
  });

  it('counts duplicates against an existing account without writing', async () => {
    await asUser(() => service().importFiles([file('march.xml', [MARCH])]));
    const extended: ParsedStatement = statement({
      entries: [...MARCH.entries, entry({ bank_reference: 'REF-3', amount: -1 })],
    });
    const response: StatementPreviewResponse = await asUser(() =>
      service().preview([file('march2.xml', [extended])]),
    );
    expect(response.statements[0]).toMatchObject({
      account: { kind: 'existing' },
      entries: 3,
      new: 1,
      duplicates: 2,
    });
    expect(await transactionCount()).toBe(2);
  });

  it('refuses the demo data and an ambiguous IBAN', async () => {
    await expect(
      asUser(() => service('demo').preview([file('march.xml', [MARCH])])),
    ).rejects.toMatchObject({ code: 'demo-mode' });
    await seedAccount(TEST_IBAN);
    await seedAccount(TEST_IBAN);
    await expect(
      asUser(() => service().preview([file('march.xml', [MARCH])])),
    ).rejects.toMatchObject({ code: 'ambiguous-account', file: 'march.xml' });
  });
});
