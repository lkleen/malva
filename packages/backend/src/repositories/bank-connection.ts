import type { AccountType } from '@malva/shared/contracts/accounts';
import type {
  BankConnection,
  BankConnectionPauseReason,
  BankConnectionSettings,
} from '@malva/shared/contracts/bank-connections';
import type { EncryptedSecret } from '../db/credential-crypto';
import { getDb } from '../db/database';
import type { Db } from '../db/database';

/** What `create` stores; the PIN is optional (a connection without one only syncs on demand). */
export interface NewBankConnection {
  readonly bank_code: string;
  readonly bank_name: string;
  readonly server_url: string;
  readonly login_name: string;
  readonly customer_id: string | null;
  readonly tan_method: string;
  readonly tan_medium: string | null;
  /** The bank's parameter data as a JSON value; stored as JSONB, never served. */
  readonly banking_information: unknown;
  readonly pin: EncryptedSecret | null;
}

/**
 * `not-found`: no such connection; `conflict`: its settings are no longer the `expected` ones;
 * `pin-required`: `next` turns automatic sync on but no PIN is stored.
 */
export type BankConnectionSettingsUpdateResult =
  'updated' | 'not-found' | 'conflict' | 'pin-required';

export interface BankConnectionSettingsUpdate {
  readonly expected: BankConnectionSettings;
  readonly next: BankConnectionSettings;
}

/** An account linked to a connection, with what the sync needs to know about it. */
export interface LinkedBankAccount {
  readonly id: number;
  /** The name the user knows the account by; `null` when it has none. */
  readonly label: string | null;
  readonly bank_account_number: string;
  readonly bank_subaccount: string | null;
  /** `YYYY-MM-DD` of the account's newest booked (not pending) transaction; `null` when none. */
  readonly last_booking_date: string | null;
}

/** A new Malva account for a bank account, created linked to the connection. */
export interface NewLinkedAccount {
  readonly connectionId: number;
  readonly holderName: string;
  readonly label: string | null;
  readonly accountNumber: string;
  readonly iban: string | null;
  readonly bic: string | null;
  readonly currency: string;
  readonly type: AccountType | null;
  readonly bankAccountNumber: string;
  readonly bankSubaccount: string | null;
}

export interface BankAccountLink {
  readonly connectionId: number;
  readonly accountId: number;
  readonly bankAccountNumber: string;
  readonly bankSubaccount: string | null;
}

/** Access to the `bank_connections` table and the account links pointing to it. */
export interface BankConnectionRepository {
  /** Every connection, ordered by `bank_name`, then `id`. Never contains the PIN. */
  list(): Promise<BankConnection[]>;
  /** The connection, or `null` when there is none with this id. */
  get(id: number): Promise<BankConnection | null>;
  /** Returns the new id. */
  create(input: NewBankConnection): Promise<number>;
  /** Sets interval, TAN method and medium while they still hold `expected`. */
  updateSettings(
    id: number,
    update: BankConnectionSettingsUpdate,
  ): Promise<BankConnectionSettingsUpdateResult>;
  /**
   * Stores (or replaces) the encrypted PIN and lifts a `pin-rejected` pause; throws when the
   * connection does not exist.
   */
  setPin(id: number, secret: EncryptedSecret): Promise<void>;
  /** Removes the PIN and switches automatic sync off (the table requires it). */
  clearPin(id: number): Promise<void>;
  /** The encrypted PIN for the FinTS session; backend-internal, never served. */
  getPin(id: number): Promise<EncryptedSecret | null>;
  /** Links an existing account to a bank account of the connection. */
  linkAccount(link: BankAccountLink): Promise<void>;
  /** Detaches every account of the connection; the accounts and their transactions stay. */
  unlinkAccounts(connectionId: number): Promise<void>;
  /** Removes the connection (and its sync runs); its accounts stay, unlinked. */
  delete(id: number): Promise<void>;
  /** The stored `banking_information` JSON; throws when the connection does not exist. */
  getBankingInformation(id: number): Promise<unknown>;
  /** Replaces `banking_information`; throws when the connection does not exist. */
  setBankingInformation(id: number, bankingInformation: unknown): Promise<void>;
  /** Pauses automatic sync for `reason`, or lifts the pause with `null`. */
  setPaused(id: number, reason: BankConnectionPauseReason | null): Promise<void>;
  /**
   * Locks the connection's row until the open transaction ends (`FOR UPDATE`); whether it exists.
   * Only meaningful inside a transaction.
   */
  lockForUpdate(id: number): Promise<boolean>;
  /** The accounts linked to the connection, ordered by id. */
  linkedAccounts(connectionId: number): Promise<LinkedBankAccount[]>;
  /** Creates an account linked to a bank account of the connection; returns its id. */
  createLinkedAccount(input: NewLinkedAccount): Promise<number>;
}

interface PinRow {
  pin_ciphertext: Uint8Array | null;
  pin_iv: Uint8Array | null;
  pin_tag: Uint8Array | null;
}

const PUBLIC_COLUMNS = `id, bank_code, bank_name, server_url, login_name, customer_id, tan_method,
  tan_medium, pin_ciphertext IS NOT NULL AS has_pin, sync_interval, paused_reason,
  consent_valid_until, last_sync_at, last_sync_status, created_at`;

export class PostgresBankConnectionRepository implements BankConnectionRepository {
  async list(): Promise<BankConnection[]> {
    return getDb().query<BankConnection>(
      `SELECT ${PUBLIC_COLUMNS} FROM bank_connections ORDER BY bank_name, id`,
    );
  }

  async get(id: number): Promise<BankConnection | null> {
    const rows: BankConnection[] = await getDb().query<BankConnection>(
      `SELECT ${PUBLIC_COLUMNS} FROM bank_connections WHERE id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  async create(input: NewBankConnection): Promise<number> {
    const rows: { id: number }[] = await getDb().query<{ id: number }>(
      `INSERT INTO bank_connections
         (bank_code, bank_name, server_url, login_name, customer_id, tan_method, tan_medium,
          pin_ciphertext, pin_iv, pin_tag, banking_information)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
       RETURNING id`,
      [
        input.bank_code,
        input.bank_name,
        input.server_url,
        input.login_name,
        input.customer_id,
        input.tan_method,
        input.tan_medium,
        input.pin?.ciphertext ?? null,
        input.pin?.iv ?? null,
        input.pin?.tag ?? null,
        JSON.stringify(input.banking_information),
      ],
    );
    const id: number | undefined = rows[0]?.id;
    if (id === undefined) throw new Error('Bank connection insert did not return an id');
    return id;
  }

  async updateSettings(
    id: number,
    update: BankConnectionSettingsUpdate,
  ): Promise<BankConnectionSettingsUpdateResult> {
    const db: Db = getDb();
    const { expected, next } = update;
    // One statement: the guards and the write cannot be separated by another writer (e.g. a
    // concurrent "forget PIN").
    const affected: number = await db.execute(
      `UPDATE bank_connections SET sync_interval = $1, tan_method = $2, tan_medium = $3
       WHERE id = $4
         AND sync_interval = $5 AND tan_method = $6 AND tan_medium IS NOT DISTINCT FROM $7
         AND ($1 = 'off' OR pin_ciphertext IS NOT NULL)`,
      [
        next.sync_interval,
        next.tan_method,
        next.tan_medium,
        id,
        expected.sync_interval,
        expected.tan_method,
        expected.tan_medium,
      ],
    );
    if (affected === 1) return 'updated';
    if (affected !== 0) throw new Error(`Updating bank connection ${id} affected ${affected} rows`);
    const existing: BankConnectionSettings[] = await db.query<BankConnectionSettings>(
      'SELECT sync_interval, tan_method, tan_medium FROM bank_connections WHERE id = $1',
      [id],
    );
    const current: BankConnectionSettings | undefined = existing[0];
    if (current === undefined) return 'not-found';
    const unchanged: boolean =
      current.sync_interval === expected.sync_interval &&
      current.tan_method === expected.tan_method &&
      current.tan_medium === expected.tan_medium;
    return unchanged ? 'pin-required' : 'conflict';
  }

  async setPin(id: number, secret: EncryptedSecret): Promise<void> {
    const affected: number = await getDb().execute(
      `UPDATE bank_connections
       SET pin_ciphertext = $1, pin_iv = $2, pin_tag = $3,
           paused_reason = CASE WHEN paused_reason = 'pin-rejected' THEN NULL ELSE paused_reason END
       WHERE id = $4`,
      [secret.ciphertext, secret.iv, secret.tag, id],
    );
    if (affected !== 1) throw new Error(`Bank connection ${id} not found`);
  }

  async clearPin(id: number): Promise<void> {
    const affected: number = await getDb().execute(
      `UPDATE bank_connections
       SET pin_ciphertext = NULL, pin_iv = NULL, pin_tag = NULL, sync_interval = 'off'
       WHERE id = $1`,
      [id],
    );
    if (affected !== 1) throw new Error(`Bank connection ${id} not found`);
  }

  async getPin(id: number): Promise<EncryptedSecret | null> {
    const rows: PinRow[] = await getDb().query<PinRow>(
      `SELECT pin_ciphertext, pin_iv, pin_tag FROM bank_connections WHERE id = $1`,
      [id],
    );
    const row: PinRow | undefined = rows[0];
    if (row === undefined) throw new Error(`Bank connection ${id} not found`);
    if (row.pin_ciphertext === null || row.pin_iv === null || row.pin_tag === null) return null;
    return {
      ciphertext: Buffer.from(row.pin_ciphertext),
      iv: Buffer.from(row.pin_iv),
      tag: Buffer.from(row.pin_tag),
    };
  }

  async linkAccount(link: BankAccountLink): Promise<void> {
    const affected: number = await getDb().execute(
      `UPDATE accounts
       SET bank_connection_id = $1, bank_account_number = $2, bank_subaccount = $3
       WHERE id = $4`,
      [link.connectionId, link.bankAccountNumber, link.bankSubaccount, link.accountId],
    );
    if (affected !== 1) throw new Error(`Account ${link.accountId} not found`);
  }

  async unlinkAccounts(connectionId: number): Promise<void> {
    await getDb().execute(
      `UPDATE accounts
       SET bank_connection_id = NULL, bank_account_number = NULL, bank_subaccount = NULL
       WHERE bank_connection_id = $1`,
      [connectionId],
    );
  }

  async delete(id: number): Promise<void> {
    await getDb().execute('DELETE FROM bank_connections WHERE id = $1', [id]);
  }

  async getBankingInformation(id: number): Promise<unknown> {
    const rows: { banking_information: unknown }[] = await getDb().query<{
      banking_information: unknown;
    }>('SELECT banking_information FROM bank_connections WHERE id = $1', [id]);
    const row: { banking_information: unknown } | undefined = rows[0];
    if (row === undefined) throw new Error(`Bank connection ${id} not found`);
    return row.banking_information;
  }

  async setBankingInformation(id: number, bankingInformation: unknown): Promise<void> {
    const affected: number = await getDb().execute(
      'UPDATE bank_connections SET banking_information = $1::jsonb WHERE id = $2',
      [JSON.stringify(bankingInformation), id],
    );
    if (affected !== 1) throw new Error(`Bank connection ${id} not found`);
  }

  async setPaused(id: number, reason: BankConnectionPauseReason | null): Promise<void> {
    const affected: number = await getDb().execute(
      'UPDATE bank_connections SET paused_reason = $1 WHERE id = $2',
      [reason, id],
    );
    if (affected !== 1) throw new Error(`Bank connection ${id} not found`);
  }

  async lockForUpdate(id: number): Promise<boolean> {
    const rows: { id: number }[] = await getDb().query<{ id: number }>(
      'SELECT id FROM bank_connections WHERE id = $1 FOR UPDATE',
      [id],
    );
    return rows.length === 1;
  }

  async linkedAccounts(connectionId: number): Promise<LinkedBankAccount[]> {
    return getDb().query<LinkedBankAccount>(
      `SELECT a.id, a.label, a.bank_account_number, a.bank_subaccount,
              (SELECT max(t.booking_date) FROM transactions t
               WHERE t.account_id = a.id AND NOT t.pending) AS last_booking_date
       FROM accounts a
       WHERE a.bank_connection_id = $1 AND a.bank_account_number IS NOT NULL
       ORDER BY a.id`,
      [connectionId],
    );
  }

  async createLinkedAccount(input: NewLinkedAccount): Promise<number> {
    const rows: { id: number }[] = await getDb().query<{ id: number }>(
      `INSERT INTO accounts
         (holder_name, label, account_number, iban, bic, currency, balance, balance_date, category,
          type, bank_connection_id, bank_account_number, bank_subaccount)
       VALUES ($1, $2, $3, $4, $5, $6, NULL, NULL, NULL, $7, $8, $9, $10)
       RETURNING id`,
      [
        input.holderName,
        input.label,
        input.accountNumber,
        input.iban,
        input.bic,
        input.currency,
        input.type,
        input.connectionId,
        input.bankAccountNumber,
        input.bankSubaccount,
      ],
    );
    const id: number | undefined = rows[0]?.id;
    if (id === undefined) throw new Error('Account insert did not return an id');
    return id;
  }
}
