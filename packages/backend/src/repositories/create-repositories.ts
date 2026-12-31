import type { AppRepositories, Repositories } from './repositories';
import { PostgresAccountRepository } from './account';
import { PostgresTransactionRepository } from './transaction';
import { PostgresCategoryRepository } from './category';
import { PostgresTaxSectionRepository } from './tax-section';
import { PostgresTaxTagRepository } from './tax-tag';
import { PostgresSettingRepository } from './setting';
import { PostgresBankConnectionRepository } from './bank-connection';
import { PostgresSyncRunRepository } from './sync-run';

/**
 * Create repository instances for the Postgres/PGlite backend. `appRepositories` are the data
 * source's own (the app database with `postgres`, fixed ones with local/demo data); the others use
 * the finance database (from `getDb()` in the user context).
 */
export function createRepositories(appRepositories: AppRepositories): Repositories {
  return {
    appUsers: appRepositories.appUsers,
    databaseConnection: appRepositories.databaseConnection,
    accounts: new PostgresAccountRepository(),
    transactions: new PostgresTransactionRepository(),
    categories: new PostgresCategoryRepository(),
    taxSections: new PostgresTaxSectionRepository(),
    taxTags: new PostgresTaxTagRepository(),
    settings: new PostgresSettingRepository(),
    bankConnections: new PostgresBankConnectionRepository(),
    syncRuns: new PostgresSyncRunRepository(),
  };
}
