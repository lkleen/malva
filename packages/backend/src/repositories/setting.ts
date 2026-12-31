import { currentUser, getDb } from '../db/database';

export interface SettingWrite {
  key: string;
  value: unknown;
}

/**
 * Per-user settings (`settings`), values stored as JSONB. The database is shared, so every access is
 * limited to the current user's rows.
 */
export interface SettingRepository {
  /** The parsed value; `undefined` only when the current user has not set the key. */
  get(key: string): Promise<unknown | undefined>;
  /** Inserts or replaces the value atomically. */
  put(params: SettingWrite): Promise<void>;
  /** Removes the value; nothing happens when it is not set. */
  delete(key: string): Promise<void>;
}

export class PostgresSettingRepository implements SettingRepository {
  /**
   * Retrieve a setting by key. Returns `undefined` only when the current user has no row for that key
   * (a legitimate "not set" state, not a failure). The value is already parsed from JSONB.
   */
  async get(key: string): Promise<unknown | undefined> {
    const db = getDb();
    const rows = await db.query<{ value: unknown }>(
      `SELECT value FROM settings WHERE username = $1 AND key = $2`,
      [currentUser(), key],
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
    const db = getDb();
    await db.execute(
      `INSERT INTO settings (username, key, value, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (username, key) DO UPDATE
       SET value = EXCLUDED.value, updated_at = now()`,
      [currentUser(), params.key, JSON.stringify(params.value)],
    );
  }

  /**
   * Delete a setting. Does nothing if the key doesn't exist.
   */
  async delete(key: string): Promise<void> {
    const db = getDb();
    await db.execute(`DELETE FROM settings WHERE username = $1 AND key = $2`, [currentUser(), key]);
  }
}
