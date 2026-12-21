import type { Repositories } from './repositories';
import type { AppUserRepository } from './app-user';
import { PostgresAccountRepository } from './account';
import { PostgresTransactionRepository } from './transaction';
import { PostgresCategoryRepository } from './category';
import { PostgresTaxSectionRepository } from './tax-section';
import { PostgresTaxTagRepository } from './tax-tag';
import { PostgresSettingRepository } from './setting';
import { PostgresBankConnectionRepository } from './bank-connection';
import { PostgresSyncRunRepository } from './sync-run';

/**
 * Create repository instances for the Postgres/PGlite backend. `appUsers` is the data source's own
 * (the app database with `postgres`, none with local/demo data); the user repositories use the
 * user database (from `getDb()` in the user context).
 */
export function createRepositories(appUsers: AppUserRepository): Repositories {
  return {
    appUsers,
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
