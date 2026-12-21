import type { UserDatabaseSettings } from '@malva/shared/contracts/user';
import type { EncryptedSecret } from '../db/credential-crypto';
import type { Db } from '../db/database';
import { translatePostgresError } from './pg-errors';

/** A user's stored database settings; the password stays encrypted with the server key. */
export interface AppUserDatabaseRecord {
  readonly settings: UserDatabaseSettings;
  readonly password: EncryptedSecret;
  /** Raised on every save, so a cached pool of an older version is replaced. */
  readonly version: number;
}

export interface AppUserDatabaseWrite {
  readonly username: string;
  readonly settings: UserDatabaseSettings;
  readonly password: EncryptedSecret;
}

interface AppUserDatabaseRow {
  db_host: string;
  db_port: number;
  db_name: string;
  db_user: string;
  db_password_ciphertext: Buffer;
  db_password_iv: Buffer;
  db_password_tag: Buffer;
  db_version: number;
}

/** The app users (`app_users` in the app database): each user's database settings. */
export interface AppUserRepository {
  /** The user's database settings; `null` while the user has none. */
  getDatabase(username: string): Promise<AppUserDatabaseRecord | null>;
  /** Whether another user has the same database; only the friendly pre-check. */
  isDatabaseUsedByOther(username: string, settings: UserDatabaseSettings): Promise<boolean>;
  /**
   * Saves the settings and raises the version; another user's database throws
   * `DuplicateKeyError`, and never overwrites that user's row.
   */
  saveDatabase(write: AppUserDatabaseWrite): Promise<void>;
  /** Every user with a database set up. */
  listUsersWithDatabase(): Promise<string[]>;
}

/** `app_users` in the app database. */
export class PostgresAppUserRepository implements AppUserRepository {
  constructor(private readonly appDb: Db) {}

  /** The user's database settings; `null` while the user has none. */
  async getDatabase(username: string): Promise<AppUserDatabaseRecord | null> {
    const rows: AppUserDatabaseRow[] = await this.appDb.query<AppUserDatabaseRow>(
      `SELECT db_host, db_port, db_name, db_user, db_password_ciphertext, db_password_iv,
              db_password_tag, db_version
       FROM app_users WHERE username = $1`,
      [username],
    );

    const row: AppUserDatabaseRow = rows[0];
    if (row === undefined) return null;

    return {
      settings: { host: row.db_host, port: row.db_port, name: row.db_name, user: row.db_user },
      password: {
        ciphertext: row.db_password_ciphertext,
        iv: row.db_password_iv,
        tag: row.db_password_tag,
      },
      version: row.db_version,
    };
  }

  /**
   * Whether another user than `username` has the same database (host compared case-insensitively,
   * port, name). Only the friendly pre-check; the unique index decides under concurrency.
   */
  async isDatabaseUsedByOther(username: string, settings: UserDatabaseSettings): Promise<boolean> {
    const rows: { username: string }[] = await this.appDb.query<{ username: string }>(
      `SELECT username FROM app_users
       WHERE username != $1 AND lower(db_host) = $2 AND db_port = $3 AND db_name = $4 LIMIT 1`,
      [username, settings.host.toLowerCase(), settings.port, settings.name],
    );
    return rows.length > 0;
  }

  /**
   * Saves the user's database settings (creating the row) and raises `db_version`. Throws
   * `DuplicateKeyError` when another user has the same database (see `isDatabaseUsedByOther`).
   */
  async saveDatabase(write: AppUserDatabaseWrite): Promise<void> {
    const { settings, password } = write;

    try {
      await this.appDb.execute(
        `INSERT INTO app_users (username, db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag, db_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, now())
         ON CONFLICT (username) DO UPDATE
         SET db_host = EXCLUDED.db_host,
             db_port = EXCLUDED.db_port,
             db_name = EXCLUDED.db_name,
             db_user = EXCLUDED.db_user,
             db_password_ciphertext = EXCLUDED.db_password_ciphertext,
             db_password_iv = EXCLUDED.db_password_iv,
             db_password_tag = EXCLUDED.db_password_tag,
             db_version = app_users.db_version + 1,
             updated_at = now()`,
        [
          write.username,
          settings.host,
          settings.port,
          settings.name,
          settings.user,
          password.ciphertext,
          password.iv,
          password.tag,
        ],
      );
    } catch (error: unknown) {
      throw translatePostgresError(error);
    }
  }

  /** Every user with a database set up. */
  async listUsersWithDatabase(): Promise<string[]> {
    const rows: { username: string }[] = await this.appDb.query<{ username: string }>(
      'SELECT username FROM app_users ORDER BY username',
    );
    return rows.map((row): string => row.username);
  }
}
