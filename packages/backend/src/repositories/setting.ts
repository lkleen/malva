import { getDb } from '../db/database';
import type { Db } from '../db/database';

export interface SettingWrite {
  key: string;
  value: unknown;
}

/** Per-user settings (`settings`), values stored as JSONB. No user column: one user per database. */
export interface SettingRepository {
  /** The parsed value; `undefined` only when the key is not set. */
  get(key: string): Promise<unknown | undefined>;
  /** Inserts or replaces the value atomically. */
  put(params: SettingWrite): Promise<void>;
  /** Removes the value; nothing happens when it is not set. */
  delete(key: string): Promise<void>;
}

export class PostgresSettingRepository implements SettingRepository {
  /**
   * Retrieve a setting by key. Returns `undefined` only when no row exists for that key
   * (a legitimate "not set" state, not a failure). The value is already parsed from JSONB.
   */
  async get(key: string): Promise<unknown | undefined> {
    const db: Db = getDb();
    const rows: { value: unknown }[] = await db.query<{ value: unknown }>(
      `SELECT value FROM settings WHERE key = $1`,
      [key],
    );
    if (rows.length === 0) {
      return undefined;
    }
    // Postgres JSONB is automatically parsed by our type parser
    return rows[0]!.value;
  }

  /**
   * Insert or update a setting. Uses `INSERT ... ON CONFLICT ... DO UPDATE`, which is atomic
   * and prevents concurrent saves from creating duplicate rows. The value is stored as JSONB.
   */
  async put(params: SettingWrite): Promise<void> {
    const db: Db = getDb();
    await db.execute(
      `INSERT INTO settings (key, value, updated_at)
       VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value, updated_at = now()`,
      [params.key, JSON.stringify(params.value)],
    );
  }

  /**
   * Delete a setting. Does nothing if the key doesn't exist.
   */
  async delete(key: string): Promise<void> {
    const db: Db = getDb();
    await db.execute(`DELETE FROM settings WHERE key = $1`, [key]);
  }
}
