import type { DatabaseConnectionSettings } from '@malva/shared/contracts/user';
import type { EncryptedSecret } from '../db/credential-crypto';
import type { Db } from '../db/database';

/** The stored database connection; the password stays encrypted with the server key. */
export interface DatabaseConnectionRecord {
  readonly settings: DatabaseConnectionSettings;
  readonly password: EncryptedSecret;
  /** Raised on every save, so a cached pool of an older version is replaced. */
  readonly version: number;
}

export interface DatabaseConnectionWrite {
  readonly settings: DatabaseConnectionSettings;
  readonly password: EncryptedSecret;
  /** Becomes owner when this is the first save. */
  readonly savedBy: string;
}

interface DatabaseConnectionRow {
  db_host: string;
  db_port: number;
  db_name: string;
  db_user: string;
  db_password_ciphertext: Buffer;
  db_password_iv: Buffer;
  db_password_tag: Buffer;
  version: number;
}

/** The one database connection of the installation (`database_connection` in the app database). */
export interface DatabaseConnectionRepository {
  /** `null` until the connection has been saved. */
  get(): Promise<DatabaseConnectionRecord | null>;
  /**
   * Saves the connection. The first save also makes `savedBy` an owner, in the same transaction;
   * later saves raise the version and change no user.
   */
  save(write: DatabaseConnectionWrite): Promise<void>;
}

/** `database_connection` in the app database. */
export class PostgresDatabaseConnectionRepository implements DatabaseConnectionRepository {
  constructor(private readonly appDb: Db) {}

  async get(): Promise<DatabaseConnectionRecord | null> {
    const rows = await this.appDb.query<DatabaseConnectionRow>(
      `SELECT db_host, db_port, db_name, db_user, db_password_ciphertext, db_password_iv,
              db_password_tag, version
       FROM database_connection`,
    );

    const row = rows[0];
    if (row === undefined) return null;

    return {
      settings: { host: row.db_host, port: row.db_port, name: row.db_name, user: row.db_user },
      password: {
        ciphertext: row.db_password_ciphertext,
        iv: row.db_password_iv,
        tag: row.db_password_tag,
      },
      version: row.version,
    };
  }

  async save(write: DatabaseConnectionWrite): Promise<void> {
    const { settings, password } = write;
    const values: readonly unknown[] = [
      settings.host,
      settings.port,
      settings.name,
      settings.user,
      password.ciphertext,
      password.iv,
      password.tag,
    ];

    await this.appDb.transaction(async (tx: Db): Promise<void> => {
      // Of two first saves at once, the second waits here for the first to commit, then updates.
      const inserted = await tx.query(
        `INSERT INTO database_connection (db_host, db_port, db_name, db_user,
           db_password_ciphertext, db_password_iv, db_password_tag)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        values,
      );

      if (inserted.length === 0) {
        await tx.execute(
          `UPDATE database_connection
           SET db_host = $1, db_port = $2, db_name = $3, db_user = $4,
               db_password_ciphertext = $5, db_password_iv = $6, db_password_tag = $7,
               version = version + 1, updated_at = now()`,
          values,
        );
        return;
      }

      await tx.execute(
        `INSERT INTO app_users (username, role) VALUES ($1, 'owner')
         ON CONFLICT (username) DO UPDATE SET role = 'owner', updated_at = now()`,
        [write.savedBy],
      );
    });
  }
}
