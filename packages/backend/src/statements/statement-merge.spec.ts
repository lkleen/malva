import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../db/database';
import { createTestDb } from '../db/test-db';
import type { StatementEntry } from './statement';
import { bookingFingerprint, mergeStatement, planMerge } from './statement-merge';
import type { MergeCounts, MergePlan, StoredBooking } from './statement-merge';
import { entry, statement } from './testing/parsed-statements';

function stored(overrides: Partial<StoredBooking> = {}): StoredBooking {
  const base: StatementEntry = entry();
  return {
    booking_date: base.booking_date,
    amount: base.amount,
    counterparty_account: base.counterparty_account,
    bank_reference: null,
    pending: false,
    ...overrides,
  };
}

describe('bookingFingerprint', () => {
  it('compares amounts in cents and accounts without spaces, case-insensitively', () => {
    expect(
      bookingFingerprint({
        booking_date: '2026-03-02',
        amount: -12.5,
        counterparty_account: 'de89 3704 0044 0532 0130 00',
      }),
    ).toBe(
      bookingFingerprint({
        booking_date: '2026-03-02',
        amount: -12.499999999,
        counterparty_account: 'DE89370400440532013000',
      }),
    );
    expect(
      bookingFingerprint({ booking_date: '2026-03-02', amount: 5, counterparty_account: null }),
    ).toBe('2026-03-02|5.00|');
  });
});

describe('planMerge', () => {
  it('treats an entry with a stored bank reference as a duplicate', () => {
    const plan: MergePlan = planMerge(
      [stored({ bank_reference: 'REF-1', amount: -99 })],
      [entry({ bank_reference: 'REF-1' }), entry({ bank_reference: 'REF-2', amount: -1 })],
    );
    expect(plan.duplicates).toBe(1);
    expect(plan.newEntries.map((e: StatementEntry) => e.bank_reference)).toEqual(['REF-2']);
  });

  it('matches by fingerprint when the stored row has no bank reference', () => {
    const plan: MergePlan = planMerge(
      [stored()],
      [entry({ bank_reference: 'REF-1', purpose: 'another purpose text' })],
    );
    expect(plan).toEqual({ newEntries: [], duplicates: 1 });
  });

  it('counts fingerprints as a multiset: stored once, arriving twice is one new', () => {
    const plan: MergePlan = planMerge([stored()], [entry(), entry()]);
    expect(plan.duplicates).toBe(1);
    expect(plan.newEntries).toHaveLength(1);
  });

  it('does not let a row matched by reference match a second time by fingerprint', () => {
    const plan: MergePlan = planMerge(
      [stored({ bank_reference: 'REF-1' })],
      [entry({ bank_reference: 'REF-1' }), entry()],
    );
    expect(plan.duplicates).toBe(1);
    expect(plan.newEntries).toHaveLength(1);
  });

  it('never matches a stored and an incoming booking that carry different references', () => {
    const plan: MergePlan = planMerge(
      [stored({ bank_reference: 'REF-A' })],
      [entry({ bank_reference: 'REF-B' })],
    );
    expect(plan.duplicates).toBe(0);
    expect(plan.newEntries).toHaveLength(1);
  });

  it('pairs as many as possible when only some sides carry a reference', () => {
    // Stored: one with REF-A, one without. Incoming: REF-B (only matches the plain row) and one
    // without (takes the REF-A row): both duplicates, whatever their document order.
    const plan: MergePlan = planMerge(
      [stored({ bank_reference: 'REF-A' }), stored()],
      [entry(), entry({ bank_reference: 'REF-B' })],
    );
    expect(plan).toEqual({ newEntries: [], duplicates: 2 });
  });

  it('never matches stored pending rows and ignores incoming pending entries', () => {
    const plan: MergePlan = planMerge(
      [stored({ pending: true, bank_reference: 'REF-1' })],
      [entry({ bank_reference: 'REF-1' }), entry({ pending: true, amount: -3 })],
    );
    expect(plan.duplicates).toBe(0);
    expect(plan.newEntries.map((e: StatementEntry) => e.bank_reference)).toEqual(['REF-1']);
  });
});

describe('mergeStatement', () => {
  let db: Db;
  let accountId: number;

  beforeEach(async () => {
    db = await createTestDb();
    const rows: { id: number }[] = await db.query<{ id: number }>(
      `INSERT INTO accounts (holder_name, account_number, currency) VALUES ('E', '1', 'EUR')
       RETURNING id`,
    );
    const id: number | undefined = rows[0]?.id;
    if (id === undefined) throw new Error('no account id');
    accountId = id;
  });

  afterEach(async () => {
    await db.close();
  });

  it('inserts new booked entries with the bank columns as parsed and no comment or category', async () => {
    const counts: MergeCounts = await db.transaction((tx: Db) =>
      mergeStatement(tx, {
        accountId,
        statement: statement({ entries: [entry({ bank_reference: 'REF-1' })] }),
      }),
    );
    expect(counts).toEqual({ entries: 1, new: 1, duplicates: 0, pending: 0 });
    const rows: { amount: number; bank_reference: string; comment: null; category_id: null }[] =
      await db.query(
        'SELECT amount, bank_reference, comment, category_id FROM transactions WHERE account_id = $1',
        [accountId],
      );
    expect(rows).toEqual([
      { amount: -12.5, bank_reference: 'REF-1', comment: null, category_id: null },
    ]);
  });

  it('updates the balance of a statement without entries', async () => {
    const counts: MergeCounts = await db.transaction((tx: Db) =>
      mergeStatement(tx, {
        accountId,
        statement: statement({ closingBalance: { amount: 42.1, date: '2026-03-31' } }),
      }),
    );
    expect(counts).toEqual({ entries: 0, new: 0, duplicates: 0, pending: 0 });
    const rows: { balance: number; balance_date: string }[] = await db.query(
      'SELECT balance, balance_date FROM accounts',
    );
    expect(rows).toEqual([{ balance: 42.1, balance_date: '2026-03-31' }]);
  });

  it('leaves the stored pending rows outside the window alone', async () => {
    await db.execute(
      `INSERT INTO transactions (account_id, booking_date, value_date, amount, pending)
       VALUES ($1, '2026-02-10', '2026-02-10', -1, true), ($1, '2026-03-10', '2026-03-10', -2, true)`,
      [accountId],
    );
    await db.transaction((tx: Db) =>
      mergeStatement(tx, {
        accountId,
        statement: statement({ kind: 'report', entries: [] }),
      }),
    );
    const rows: { booking_date: string }[] = await db.query<{ booking_date: string }>(
      'SELECT booking_date FROM transactions WHERE pending',
    );
    expect(rows).toEqual([{ booking_date: '2026-02-10' }]);
  });
});
