import type { BankConnection, SyncInterval } from '@malva/shared/contracts/bank-connections';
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

/** `not-found`: no such connection; `conflict`: its interval is no longer the `expected` one. */
export type BankConnectionSettingsUpdateResult = 'updated' | 'not-found' | 'conflict';

export interface BankConnectionSettingsUpdate {
  readonly expected: SyncInterval;
  readonly next: SyncInterval;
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
  /** Sets the sync interval while it still holds `expected`. */
  updateSettings(
    id: number,
    update: BankConnectionSettingsUpdate,
  ): Promise<BankConnectionSettingsUpdateResult>;
  /** Stores (or replaces) the encrypted PIN; throws when the connection does not exist. */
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
    // One statement: the guard and the write cannot be separated by another writer.
    const affected: number = await db.execute(
      `UPDATE bank_connections SET sync_interval = $1
       WHERE id = $2 AND sync_interval IS NOT DISTINCT FROM $3`,
      [update.next, id, update.expected],
    );
    if (affected === 1) return 'updated';
    if (affected !== 0) throw new Error(`Updating bank connection ${id} affected ${affected} rows`);
    const existing: { id: number }[] = await db.query<{ id: number }>(
      'SELECT id FROM bank_connections WHERE id = $1',
      [id],
    );
    return existing.length === 0 ? 'not-found' : 'conflict';
  }

  async setPin(id: number, secret: EncryptedSecret): Promise<void> {
    const affected: number = await getDb().execute(
      `UPDATE bank_connections SET pin_ciphertext = $1, pin_iv = $2, pin_tag = $3 WHERE id = $4`,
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
}
