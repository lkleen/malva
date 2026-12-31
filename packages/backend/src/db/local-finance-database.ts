import { PGlite } from '@electric-sql/pglite';
import { PgliteDb } from './database';
import type { Db } from './database';
import type { FinanceDatabase, FinanceDatabaseLookup } from './finance-database';
import { applyMigrations } from './migrations/migration';
import { userMigrations } from './migrations/user';

/**
 * `FinanceDatabase` for local mode: one PGlite database in a folder. Opened with `open()`, which
 * applies the migrations before the server takes requests.
 */
export class LocalFinanceDatabase implements FinanceDatabase {
  private constructor(private readonly db: Db) {}

  /**
   * Opens (or creates) the database in `dbDir` and applies the migrations.
   *
   * @throws SchemaTooNewError when the folder holds a newer Malva schema; startup fails.
   */
  static async open(dbDir: string): Promise<LocalFinanceDatabase> {
    const db: Db = new PgliteDb(new PGlite(dbDir));
    try {
      await applyMigrations(db, userMigrations);
    } catch (error: unknown) {
      await db.close();
      throw error;
    }
    return new LocalFinanceDatabase(db);
  }

  async acquire(): Promise<FinanceDatabaseLookup> {
    return {
      status: 'configured',
      database: {
        db: this.db,
        settings: { host: 'local', port: 0, name: 'local', user: 'local' },
      },
    };
  }

  async status(): Promise<'configured' | 'unconfigured'> {
    return 'configured';
  }

  invalidate(): void {
    // The local database is never replaced; nothing to invalidate.
  }
}
