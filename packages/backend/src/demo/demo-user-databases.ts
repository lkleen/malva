import type { Db } from '../db/database';
import type { UserDatabaseLookup, UserDatabases } from '../db/user-databases';

/**
 * `UserDatabases` for demo mode: one in-memory PGlite database, shared by all allowed users.
 * The database is created at startup with demo data seeded.
 */
export class DemoUserDatabases implements UserDatabases {
  constructor(
    private readonly db: Db,
    private readonly allowedUsers: readonly string[],
  ) {}

  async acquire(): Promise<UserDatabaseLookup> {
    return {
      status: 'configured',
      database: {
        db: this.db,
        settings: { host: 'demo', port: 0, name: 'demo', user: 'demo' },
      },
    };
  }

  async databaseStatus(): Promise<'configured' | 'unconfigured'> {
    return 'configured';
  }

  async listUsersWithDatabase(): Promise<string[]> {
    return [...this.allowedUsers];
  }

  invalidate(): void {
    // The demo database is never replaced; nothing to invalidate
  }
}
