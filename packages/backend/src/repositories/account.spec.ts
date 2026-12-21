import { describe, it, expect, beforeEach } from 'vitest';
import { createTestDb } from '../db/test-db';
import type { Db } from '../db/database';
import { runWithUserContext } from '../db/database';
import { PostgresAccountRepository } from './account';
import { seedAccount } from './testing/seed';
import type { AccountRow } from '@malva/shared/contracts/accounts';

describe('PostgresAccountRepository', () => {
  let db: Db;
  let repo: PostgresAccountRepository;

  beforeEach(async () => {
    db = await createTestDb();
    repo = new PostgresAccountRepository();
  });

  describe('list', () => {
    it('returns every account ordered by label NULLS LAST, then id', async () => {
      await seedAccount(db, {
        holder_name: 'Alice',
        label: 'Checking',
        account_number: '1234',
        iban: null,
        bic: null,
        currency: 'EUR',
        balance: 100.5,
        category: null,
        balance_date: null,
        bank_connection_id: null,
        bank_account_number: null,
        bank_subaccount: null,
        type: null,
      });
      await seedAccount(db, {
        holder_name: 'Alice',
        label: 'Savings',
        account_number: '5678',
        iban: 'DE89370400440532013000',
        bic: 'COBADEFFXXX',
        currency: 'EUR',
        balance: 500.25,
        category: 'personal',
        balance_date: null,
        bank_connection_id: null,
        bank_account_number: null,
        bank_subaccount: null,
        type: null,
      });
      await seedAccount(db, {
        holder_name: 'Bob',
        label: null,
        account_number: '9999',
        iban: null,
        bic: null,
        currency: 'USD',
        balance: null,
        category: null,
        balance_date: null,
        bank_connection_id: null,
        bank_account_number: null,
        bank_subaccount: null,
        type: null,
      });
      await seedAccount(db, {
        holder_name: 'Alice',
        label: 'Checking',
        account_number: '1111',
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

      const accounts: AccountRow[] = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.list(),
      );

      expect(accounts).toHaveLength(4);
      // Order: label (Checking, Checking by id, Savings), then nulls
      expect(accounts[0]!.account_number).toBe('1234');
      expect(accounts[1]!.account_number).toBe('1111');
      expect(accounts[2]!.account_number).toBe('5678');
      expect(accounts[3]!.account_number).toBe('9999');
    });

    it('returns all columns in AccountRow order', async () => {
      const id: number = await seedAccount(db, {
        holder_name: 'Charlie',
        label: 'Main',
        account_number: '2222',
        iban: 'GB82WEST12345698765432',
        bic: 'MIDLGB22',
        currency: 'GBP',
        balance: 1234.56,
        category: 'business',
        balance_date: null,
        bank_connection_id: null,
        bank_account_number: null,
        bank_subaccount: null,
        type: null,
      });

      const accounts: AccountRow[] = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.list(),
      );

      expect(accounts[0]).toEqual({
        id,
        holder_name: 'Charlie',
        label: 'Main',
        account_number: '2222',
        iban: 'GB82WEST12345698765432',
        bic: 'MIDLGB22',
        currency: 'GBP',
        balance: 1234.56,
        balance_date: null,
        bank_connection_id: null,
        bank_account_number: null,
        bank_subaccount: null,
        type: null,
        category: 'business',
      });
    });

    it('returns numeric balance as number', async () => {
      await seedAccount(db, {
        holder_name: 'Test',
        label: 'Test',
        account_number: '0',
        iban: null,
        bic: null,
        currency: 'EUR',
        balance: 999.99,
        category: null,
        balance_date: null,
        bank_connection_id: null,
        bank_account_number: null,
        bank_subaccount: null,
        type: null,
      });

      const accounts: AccountRow[] = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.list(),
      );

      expect(accounts[0]!.balance).toBe(999.99);
      expect(typeof accounts[0]!.balance).toBe('number');
    });

    it('returns an empty array when no accounts exist', async () => {
      const accounts: AccountRow[] = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.list(),
      );

      expect(accounts).toEqual([]);
    });
  });
  describe('updateType', () => {
    const fields: Omit<AccountRow, 'id'> = {
      holder_name: 'Dana',
      label: 'Giro',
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
    };

    it('sets the type while the account still holds the expected one', async () => {
      const id: number = await seedAccount(db, fields);

      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.updateType(id, { expected: null, next: 'checking' }),
      );

      expect(result).toBe('updated');
      const accounts: AccountRow[] = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.list(),
      );
      expect(accounts[0]!.type).toBe('checking');
    });

    it('answers conflict when the type changed meanwhile, and leaves it', async () => {
      const id: number = await seedAccount(db, { ...fields, type: 'savings' });

      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.updateType(id, { expected: null, next: 'checking' }),
      );

      expect(result).toBe('conflict');
      const accounts: AccountRow[] = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.list(),
      );
      expect(accounts[0]!.type).toBe('savings');
    });

    it('answers not-found for an unknown account', async () => {
      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.updateType(999, { expected: null, next: 'loan' }),
      );

      expect(result).toBe('not-found');
    });
  });
});
