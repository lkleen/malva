import { describe, it, expect, beforeEach } from 'vitest';
import { createTestDb } from '../db/test-db';
import type { Db } from '../db/database';
import { runWithUserContext } from '../db/database';
import type { EncryptedSecret } from '../db/credential-crypto';
import { PostgresBankConnectionRepository } from './bank-connection';
import type { NewBankConnection } from './bank-connection';
import { seedAccount } from './testing/seed';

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

    const list = await run(() => repo.list());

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

  it('updateSettings sets the interval, answers conflict and not-found', async () => {
    const id: number = await run(() => repo.create(newConnection({ pin: SECRET })));

    expect(await run(() => repo.updateSettings(id, { expected: 'off', next: 'daily' }))).toBe(
      'updated',
    );
    expect(await run(() => repo.updateSettings(id, { expected: 'off', next: 'weekly' }))).toBe(
      'conflict',
    );
    expect(await run(() => repo.updateSettings(999, { expected: 'off', next: 'daily' }))).toBe(
      'not-found',
    );
    expect((await run(() => repo.get(id)))!.sync_interval).toBe('daily');
  });

  it('refuses automatic sync without a PIN (table check)', async () => {
    const id: number = await run(() => repo.create(newConnection()));

    await expect(
      run(() => repo.updateSettings(id, { expected: 'off', next: 'daily' })),
    ).rejects.toThrow();
  });

  it('setPin / getPin round-trip, clearPin removes it and turns sync off', async () => {
    const id: number = await run(() => repo.create(newConnection()));
    expect(await run(() => repo.getPin(id))).toBeNull();

    await run(() => repo.setPin(id, SECRET));
    const stored: EncryptedSecret | null = await run(() => repo.getPin(id));
    expect(stored?.ciphertext.equals(SECRET.ciphertext)).toBe(true);
    expect(stored?.iv.equals(SECRET.iv)).toBe(true);
    expect(stored?.tag.equals(SECRET.tag)).toBe(true);

    await run(() => repo.updateSettings(id, { expected: 'off', next: '6h' }));
    await run(() => repo.clearPin(id));

    const connection = await run(() => repo.get(id));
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
    const linked = await db.query<{ bank_connection_id: number | null }>(
      'SELECT bank_connection_id FROM accounts WHERE id = $1',
      [accountId],
    );
    expect(linked[0]!.bank_connection_id).toBe(id);

    await run(() => repo.unlinkAccounts(id));
    const unlinked = await db.query<{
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

    const after = await db.query<{ bank_connection_id: number | null }>(
      'SELECT bank_connection_id FROM accounts WHERE id = $1',
      [accountId],
    );
    expect(after).toEqual([{ bank_connection_id: null }]);
    expect(await run(() => repo.list())).toEqual([]);
  });
});
