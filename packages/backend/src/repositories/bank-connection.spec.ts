import { describe, it, expect, beforeEach } from 'vitest';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type {
  BankConnection,
  BankConnectionSettings,
  SyncInterval,
} from '@malva/shared/contracts/bank-connections';
import { createTestDb } from '../db/test-db';
import type { Db } from '../db/database';
import { runWithUserContext } from '../db/database';
import type { EncryptedSecret } from '../db/credential-crypto';
import { PostgresBankConnectionRepository } from './bank-connection';
import type { NewBankConnection } from './bank-connection';
import { seedAccount, seedTransaction } from './testing/seed';

const SECRET: EncryptedSecret = {
  ciphertext: Buffer.from('cipher'),
  iv: Buffer.from('iv-iv-iv-iv'),
  tag: Buffer.from('tag-tag-tag-tag-'),
};

function newConnection(overrides: Partial<NewBankConnection> = {}): NewBankConnection {
  return {
    bank_code: '12030000',
    bank_name: 'Testbank',
    server_url: 'https://fints.example.com/',
    login_name: 'alice',
    customer_id: null,
    tan_method: '902',
    tan_medium: null,
    banking_information: { upd: { version: 1 } },
    pin: null,
    ...overrides,
  };
}

function settings(syncInterval: SyncInterval): BankConnectionSettings {
  return { sync_interval: syncInterval, tan_method: '902', tan_medium: null };
}

const ACCOUNT: Omit<AccountRow, 'id'> = {
  holder_name: 'Alice',
  label: 'Giro',
  account_number: '1',
  iban: null,
  bic: null,
  currency: 'EUR',
  balance: null,
  category: null,
  balance_date: null,
  type: null,
  bank_connection_id: null,
  bank_account_number: null,
  bank_subaccount: null,
};

describe('PostgresBankConnectionRepository', () => {
  let db: Db;
  let repo: PostgresBankConnectionRepository;

  beforeEach(async () => {
    db = await createTestDb();
    repo = new PostgresBankConnectionRepository();
  });

  function run<T>(fn: () => Promise<T>): Promise<T> {
    return runWithUserContext({ user: 'test', database: db }, fn);
  }

  it('lists connections by bank name, with has_pin and without any secret', async () => {
    await run(() => repo.create(newConnection({ bank_name: 'Zeta', pin: SECRET })));
    await run(() => repo.create(newConnection({ bank_name: 'Alpha' })));

    const list: BankConnection[] = await run(() => repo.list());

    expect(list.map((c) => c.bank_name)).toEqual(['Alpha', 'Zeta']);
    expect(list.map((c) => c.has_pin)).toEqual([false, true]);
    for (const connection of list) {
      expect(Object.keys(connection)).not.toContain('pin_ciphertext');
      expect(Object.keys(connection)).not.toContain('banking_information');
      expect(typeof connection.created_at).toBe('string');
      expect(new Date(connection.created_at).toISOString()).toBe(connection.created_at);
    }
    expect(list[0]!.sync_interval).toBe('off');
  });

  it('get returns the connection or null', async () => {
    const id: number = await run(() => repo.create(newConnection()));

    expect((await run(() => repo.get(id)))?.login_name).toBe('alice');
    expect(await run(() => repo.get(999))).toBeNull();
  });

  it('updateSettings sets interval and TAN method, answers conflict, pin-required and not-found', async () => {
    const id: number = await run(() => repo.create(newConnection({ pin: SECRET })));

    expect(
      await run(() =>
        repo.updateSettings(id, {
          expected: settings('off'),
          next: { sync_interval: 'daily', tan_method: '920', tan_medium: 'Phone' },
        }),
      ),
    ).toBe('updated');
    expect(
      await run(() =>
        repo.updateSettings(id, { expected: settings('off'), next: settings('weekly') }),
      ),
    ).toBe('conflict');
    expect(
      await run(() =>
        repo.updateSettings(999, { expected: settings('off'), next: settings('daily') }),
      ),
    ).toBe('not-found');
    const connection: BankConnection | null = await run(() => repo.get(id));
    expect(connection).toMatchObject({
      sync_interval: 'daily',
      tan_method: '920',
      tan_medium: 'Phone',
    });
  });

  it('updateSettings answers pin-required for automatic sync without a PIN', async () => {
    const id: number = await run(() => repo.create(newConnection()));

    expect(
      await run(() =>
        repo.updateSettings(id, { expected: settings('off'), next: settings('daily') }),
      ),
    ).toBe('pin-required');
    expect((await run(() => repo.get(id)))!.sync_interval).toBe('off');
  });

  it('setPin / getPin round-trip, clearPin removes it and turns sync off', async () => {
    const id: number = await run(() => repo.create(newConnection()));
    expect(await run(() => repo.getPin(id))).toBeNull();

    await run(() => repo.setPin(id, SECRET));
    const stored: EncryptedSecret | null = await run(() => repo.getPin(id));
    expect(stored?.ciphertext.equals(SECRET.ciphertext)).toBe(true);
    expect(stored?.iv.equals(SECRET.iv)).toBe(true);
    expect(stored?.tag.equals(SECRET.tag)).toBe(true);

    await run(() => repo.updateSettings(id, { expected: settings('off'), next: settings('6h') }));
    await run(() => repo.clearPin(id));

    const connection: BankConnection | null = await run(() => repo.get(id));
    expect(connection!.has_pin).toBe(false);
    expect(connection!.sync_interval).toBe('off');
    expect(await run(() => repo.getPin(id))).toBeNull();
  });

  it('throws for an unknown connection on setPin, clearPin and getPin', async () => {
    await expect(run(() => repo.setPin(999, SECRET))).rejects.toThrow();
    await expect(run(() => repo.clearPin(999))).rejects.toThrow();
    await expect(run(() => repo.getPin(999))).rejects.toThrow();
  });

  it('rejects a partial PIN (table check)', async () => {
    const id: number = await run(() => repo.create(newConnection()));

    await expect(
      db.execute(`UPDATE bank_connections SET pin_ciphertext = '\\x01' WHERE id = $1`, [id]),
    ).rejects.toThrow();
  });

  it('links and unlinks accounts, and delete keeps the accounts unlinked', async () => {
    const id: number = await run(() => repo.create(newConnection()));
    const accountId: number = await seedAccount(db, {
      holder_name: 'Alice',
      label: 'Giro',
      account_number: '1',
      iban: null,
      bic: null,
      currency: 'EUR',
      balance: null,
      category: null,
      balance_date: null,
      type: null,
      bank_connection_id: null,
      bank_account_number: null,
      bank_subaccount: null,
    });

    await run(() =>
      repo.linkAccount({
        connectionId: id,
        accountId,
        bankAccountNumber: '123',
        bankSubaccount: null,
      }),
    );
    const linked: { bank_connection_id: number | null }[] = await db.query<{
      bank_connection_id: number | null;
    }>('SELECT bank_connection_id FROM accounts WHERE id = $1', [accountId]);
    expect(linked[0]!.bank_connection_id).toBe(id);

    await run(() => repo.unlinkAccounts(id));
    const unlinked: {
      bank_connection_id: number | null;
      bank_account_number: string | null;
    }[] = await db.query<{
      bank_connection_id: number | null;
      bank_account_number: string | null;
    }>('SELECT bank_connection_id, bank_account_number FROM accounts WHERE id = $1', [accountId]);
    expect(unlinked[0]).toEqual({ bank_connection_id: null, bank_account_number: null });

    await run(() =>
      repo.linkAccount({
        connectionId: id,
        accountId,
        bankAccountNumber: '123',
        bankSubaccount: null,
      }),
    );
    await run(() => repo.delete(id));

    const after: { bank_connection_id: number | null }[] = await db.query<{
      bank_connection_id: number | null;
    }>('SELECT bank_connection_id FROM accounts WHERE id = $1', [accountId]);
    expect(after).toEqual([{ bank_connection_id: null }]);
    expect(await run(() => repo.list())).toEqual([]);
  });

  it('setPin lifts a pin-rejected pause but keeps other pauses', async () => {
    const id: number = await run(() => repo.create(newConnection()));
    await run(() => repo.setPaused(id, 'pin-rejected'));
    await run(() => repo.setPin(id, SECRET));
    expect((await run(() => repo.get(id)))!.paused_reason).toBeNull();

    await run(() => repo.setPaused(id, 'tan-required'));
    await run(() => repo.setPin(id, SECRET));
    expect((await run(() => repo.get(id)))!.paused_reason).toBe('tan-required');
    await expect(run(() => repo.setPaused(999, null))).rejects.toThrow();
  });

  it('stores and reads the banking information', async () => {
    const id: number = await run(() => repo.create(newConnection()));
    expect(await run(() => repo.getBankingInformation(id))).toEqual({ upd: { version: 1 } });

    await run(() => repo.setBankingInformation(id, { bpd: 'x', accounts: [] }));

    expect(await run(() => repo.getBankingInformation(id))).toEqual({ bpd: 'x', accounts: [] });
    await expect(run(() => repo.getBankingInformation(999))).rejects.toThrow();
    await expect(run(() => repo.setBankingInformation(999, {}))).rejects.toThrow();
  });

  it('lockForUpdate tells whether the connection exists', async () => {
    const id: number = await run(() => repo.create(newConnection()));

    expect(
      await db.transaction((tx) =>
        runWithUserContext({ user: 'test', database: tx }, () => repo.lockForUpdate(id)),
      ),
    ).toBe(true);
    expect(
      await db.transaction((tx) =>
        runWithUserContext({ user: 'test', database: tx }, () => repo.lockForUpdate(999)),
      ),
    ).toBe(false);
  });

  it('creates linked accounts and lists them with their last booked date', async () => {
    const id: number = await run(() => repo.create(newConnection()));
    const created: number = await run(() =>
      repo.createLinkedAccount({
        connectionId: id,
        holderName: 'Alice',
        label: 'Visa',
        accountNumber: '4711',
        iban: null,
        bic: null,
        currency: 'EUR',
        type: 'credit_card',
        bankAccountNumber: '4711',
        bankSubaccount: '01',
      }),
    );
    const other: number = await seedAccount(db, ACCOUNT);
    const base: Omit<TransactionRow, 'id' | 'booking_date' | 'pending'> = {
      account_id: created,
      value_date: '2026-12-01',
      amount: -5,
      balance: null,
      counterparty_name: null,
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
      bank_reference: null,
    };
    await seedTransaction(db, { ...base, booking_date: '2026-12-01', pending: false });
    await seedTransaction(db, { ...base, booking_date: '2026-12-10', pending: true });
    await seedTransaction(db, {
      ...base,
      account_id: other,
      booking_date: '2026-12-20',
      pending: false,
    });

    expect(await run(() => repo.linkedAccounts(id))).toEqual([
      {
        id: created,
        bank_account_number: '4711',
        bank_subaccount: '01',
        last_booking_date: '2026-12-01',
      },
    ]);
    const rows: { type: string; label: string }[] = await db.query<{ type: string; label: string }>(
      'SELECT type, label FROM accounts WHERE id = $1',
      [created],
    );
    expect(rows[0]).toEqual({ type: 'credit_card', label: 'Visa' });
  });
});
