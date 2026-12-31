import type { AppUserRepository } from './app-user';
import type { DatabaseConnectionRepository } from './database-connection';
import type { AccountRepository } from './account';
import type { TaxSectionRepository } from './tax-section';
import type { TaxTagRepository } from './tax-tag';
import type { TransactionRepository } from './transaction';
import type { CategoryRepository } from './category';
import type { SettingRepository } from './setting';
import type { BankConnectionRepository } from './bank-connection';
import type { SyncRunRepository } from './sync-run';

/**
 * Every repository the app works with, built once at startup for the configured data source
 * (`DATA_SOURCE`: postgres, local, or demo) and handed to the routers and services, which take
 * only the members they use (`Pick<Repositories, …>`).
 */
export interface Repositories {
  readonly appUsers: AppUserRepository;
  readonly databaseConnection: DatabaseConnectionRepository;
  readonly accounts: AccountRepository;
  readonly transactions: TransactionRepository;
  readonly categories: CategoryRepository;
  readonly taxSections: TaxSectionRepository;
  readonly taxTags: TaxTagRepository;
  readonly settings: SettingRepository;
  readonly bankConnections: BankConnectionRepository;
  readonly syncRuns: SyncRunRepository;
}

/** The repositories of the app database, which each data source provides itself. */
export type AppRepositories = Pick<Repositories, 'appUsers' | 'databaseConnection'>;
