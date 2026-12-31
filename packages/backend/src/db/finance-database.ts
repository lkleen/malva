import type { Db } from './database';
import type { DatabaseConnectionSettings } from '@malva/shared/contracts/user';

/** The finance database, ready to use. */
export interface FinanceDatabaseHandle {
  readonly db: Db;
  readonly settings: DatabaseConnectionSettings;
}

/**
 * What `FinanceDatabase.acquire` found:
 * - `configured` — the database, with migrations applied;
 * - `unconfigured` — no database set up yet;
 * - `host-not-allowed` — the stored host is no longer on `ALLOWED_DB_HOSTS`;
 * - `schema-too-new` — the database holds a newer Malva schema than this server knows.
 */
export type FinanceDatabaseLookup =
  | { readonly status: 'configured'; readonly database: FinanceDatabaseHandle }
  | { readonly status: 'unconfigured' }
  | { readonly status: 'host-not-allowed' }
  | { readonly status: 'schema-too-new' };

/**
 * The one database with the installation's finance data, shared by all its users: a PostgreSQL
 * database an owner configures, one local PGlite database, or the demo data in memory. It does not
 * know who is asking; the caller decides who may use it.
 */
export interface FinanceDatabase {
  /** The database, ready to use, or why there is none. */
  acquire(): Promise<FinanceDatabaseLookup>;
  /** Whether a usable database is set up; opens nothing. */
  status(): Promise<'configured' | 'unconfigured'>;
  /** Forgets what is cached. Call it after the connection was saved. */
  invalidate(): void;
}
