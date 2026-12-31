import type { Db } from '../db/database';
import type { FinanceDatabase, FinanceDatabaseLookup } from '../db/finance-database';

/**
 * `FinanceDatabase` for demo mode: one in-memory PGlite database, created at startup with the demo
 * data seeded.
 */
export class DemoFinanceDatabase implements FinanceDatabase {
  constructor(private readonly db: Db) {}

  async acquire(): Promise<FinanceDatabaseLookup> {
    return {
      status: 'configured',
      database: {
        db: this.db,
        settings: { host: 'demo', port: 0, name: 'demo', user: 'demo' },
      },
    };
  }

  async status(): Promise<'configured' | 'unconfigured'> {
    return 'configured';
  }

  invalidate(): void {
    // The demo database is never replaced; nothing to invalidate.
  }
}
