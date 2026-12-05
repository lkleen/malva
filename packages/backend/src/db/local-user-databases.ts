import { PGlite } from '@electric-sql/pglite';
import { PgliteDb } from './database';
import type { Db } from './database';
import { applyMigrations } from './migrations/migration';
import { userMigrations } from './migrations/user';
import type { UserDatabaseLookup, UserDatabases } from './user-databases';

/**
 * `UserDatabases` for local mode: one PGlite database in a folder, used by exactly one allowed
 * user. Opened with `open()`, which applies the migrations before the server takes requests.
 */
export class LocalUserDatabases implements UserDatabases {
  private constructor(
    private readonly db: Db,
    private readonly allowedUser: string,
  ) {}

  /**
   * Opens (or creates) the database in `dbDir` and applies the user migrations.
   *
   * @throws SchemaTooNewError when the folder holds a newer Malva schema; startup fails.
   */
  static async open(dbDir: string, allowedUser: string): Promise<LocalUserDatabases> {
    const db: Db = new PgliteDb(new PGlite(dbDir));
    try {
      await applyMigrations(db, userMigrations);
    } catch (error: unknown) {
      await db.close();
      throw error;
    }
    return new LocalUserDatabases(db, allowedUser);
  }

  async acquire(username: string): Promise<UserDatabaseLookup> {
    if (username !== this.allowedUser) return { status: 'unconfigured' };
    return {
      status: 'configured',
      database: {
        db: this.db,
        settings: { host: 'local', port: 0, name: 'local', user: username },
      },
    };
  }

  async databaseStatus(username: string): Promise<'configured' | 'unconfigured'> {
    return username === this.allowedUser ? 'configured' : 'unconfigured';
  }

  async listUsersWithDatabase(): Promise<string[]> {
    return [this.allowedUser];
  }

  invalidate(): void {
    // The local database is never replaced; nothing to invalidate.
  }
}
