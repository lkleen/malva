import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import type {
  AppUser,
  DatabaseConnectionSettings,
  DatabaseConnectionTestResponse,
} from '@malva/shared/contracts/user';
import type {
  AllowedDbHost,
  Config,
  DemoConfig,
  LocalConfig,
  PostgresConfig,
} from './config/config';
import { testDatabaseConnection } from './db/connection';
import type { DatabaseConnectionTarget } from './db/connection';
import { CredentialCrypto } from './db/credential-crypto';
import { PG_TYPES, PgDb } from './db/database';
import type { Db } from './db/database';
import type { FinanceDatabase } from './db/finance-database';
import { LocalFinanceDatabase } from './db/local-finance-database';
import { appMigrations } from './db/migrations/app';
import { applyMigrations } from './db/migrations/migration';
import { PostgresFinanceDatabase } from './db/postgres-finance-database';
import { createDemoDatabase } from './demo/demo-database';
import { DemoFinanceDatabase } from './demo/demo-finance-database';
import { getLogger } from './logging/logger';
import { runOutsideTrace } from './logging/trace-context';
import { PostgresAppUserRepository } from './repositories/app-user';
import type { AppUserRepository } from './repositories/app-user';
import { createRepositories } from './repositories/create-repositories';
import { PostgresDatabaseConnectionRepository } from './repositories/database-connection';
import type {
  DatabaseConnectionRecord,
  DatabaseConnectionRepository,
} from './repositories/database-connection';
import type { Repositories } from './repositories/repositories';

/** Everything that differs between the three data sources. */
export interface DataSourceParts {
  readonly repositories: Repositories;
  /** The one database with the finance data, shared by all users. */
  readonly financeDatabase: FinanceDatabase;
  /**
   * The server key instance (`CREDENTIALS_KEY`): it encrypts the database password
   * (`postgres`) and the stored bank PINs (`postgres`, `local`). Demo data stores neither, so there
   * it holds a random key that lives only as long as the process.
   */
  readonly crypto: CredentialCrypto;
  /** The hosts an owner may point the database connection at; none with local/demo data. */
  readonly allowedDbHosts: readonly AllowedDbHost[];
  /** Tests a database connection; refused with local/demo data, whose database is fixed. */
  readonly testDatabase: (
    target: DatabaseConnectionTarget,
  ) => Promise<DatabaseConnectionTestResponse>;
}

export interface DataSourceParams {
  readonly config: Config;
  /** The demo data file; read only with `DATA_SOURCE=demo` (`demoDataFilePath()` in the server). */
  readonly demoDataPath: string;
}

/**
 * The users of local/demo mode: there is no app database, so `INITIAL_OWNER` is the owner and
 * nobody else can get access.
 */
class FixedAppUserRepository implements AppUserRepository {
  private readonly owner: AppUser;

  constructor(
    ownerName: string,
    private readonly dataSource: 'local' | 'demo',
  ) {
    this.owner = { username: ownerName, role: 'owner', requestedAt: null };
  }

  async find(username: string): Promise<AppUser | null> {
    return username === this.owner.username ? this.owner : null;
  }

  async list(): Promise<AppUser[]> {
    return [this.owner];
  }

  async requestAccess(): Promise<void> {
    this.refuse();
  }

  async setRole(): Promise<void> {
    this.refuse();
  }

  async remove(): Promise<void> {
    this.refuse();
  }

  private refuse(): never {
    throw new Error(`Users cannot be managed with DATA_SOURCE=${this.dataSource}`);
  }
}

/** The database connection of local/demo mode: none, as the server fixes the database. */
class NoDatabaseConnectionRepository implements DatabaseConnectionRepository {
  constructor(private readonly dataSource: 'local' | 'demo') {}

  async get(): Promise<DatabaseConnectionRecord | null> {
    return null;
  }

  async save(): Promise<void> {
    throw new Error(`No database connection can be saved with DATA_SOURCE=${this.dataSource}`);
  }
}

function createFixedRepositories(config: LocalConfig | DemoConfig): Repositories {
  return createRepositories({
    appUsers: new FixedAppUserRepository(config.INITIAL_OWNER, config.DATA_SOURCE),
    databaseConnection: new NoDatabaseConnectionRepository(config.DATA_SOURCE),
  });
}

/** The process-lifetime key of demo mode, where nothing is encrypted. */
function throwawayCrypto(): CredentialCrypto {
  return new CredentialCrypto(randomBytes(32));
}

function refuseTest(what: string): (target: DatabaseConnectionSettings) => Promise<never> {
  return async (): Promise<never> => {
    throw new Error(`No database connection can be tested ${what}`);
  };
}

async function createPostgresParts(config: PostgresConfig): Promise<DataSourceParts> {
  const appPool: Pool = new Pool({
    host: config.DB_HOST,
    port: config.DB_PORT,
    database: config.DB_NAME,
    user: config.DB_USER,
    password: config.DB_PASSWORD,
    max: 10,
    connectionTimeoutMillis: 5000,
    types: PG_TYPES,
  });
  // An idle client's connection error is emitted on the pool; unhandled it would end the process.
  appPool.on('error', (err: Error): void => {
    runOutsideTrace((): void => getLogger().error({ err }, 'App database pool error'));
  });
  const appDb: Db = new PgDb(appPool);
  // The app database holds only the users and the database connection; the finance tables are
  // created when that database is first used (see `db/postgres-finance-database.ts`).
  await applyMigrations(appDb, appMigrations, 'app_schema_migrations');

  const crypto: CredentialCrypto = new CredentialCrypto(config.CREDENTIALS_KEY);
  const repositories: Repositories = createRepositories({
    appUsers: new PostgresAppUserRepository(appDb),
    databaseConnection: new PostgresDatabaseConnectionRepository(appDb),
  });
  return {
    repositories,
    financeDatabase: new PostgresFinanceDatabase({
      crypto,
      allowedHosts: config.ALLOWED_DB_HOSTS,
      databaseConnection: repositories.databaseConnection,
    }),
    crypto,
    allowedDbHosts: config.ALLOWED_DB_HOSTS,
    testDatabase: testDatabaseConnection,
  };
}

async function createLocalParts(config: LocalConfig): Promise<DataSourceParts> {
  getLogger().info('Opening the local database');
  return {
    repositories: createFixedRepositories(config),
    financeDatabase: await LocalFinanceDatabase.open(config.LOCAL_DB_DIR),
    crypto: new CredentialCrypto(config.CREDENTIALS_KEY),
    allowedDbHosts: [],
    testDatabase: refuseTest('in local mode'),
  };
}

/**
 * The demo data in an in-memory PGlite: no database server reached, nothing written back to the
 * file (see `demo/demo-database.ts`).
 */
async function createDemoParts(config: DemoConfig, demoDataPath: string): Promise<DataSourceParts> {
  const demoDb: Db = await createDemoDatabase(demoDataPath, config.INITIAL_OWNER);
  getLogger().info('Demo data: changes stay in memory and are lost on restart');
  return {
    repositories: createFixedRepositories(config),
    financeDatabase: new DemoFinanceDatabase(demoDb),
    crypto: throwawayCrypto(),
    allowedDbHosts: [],
    testDatabase: refuseTest('with the demo data'),
  };
}

/** Builds the repositories and the finance database of the configured `DATA_SOURCE`. */
export async function createDataSource(params: DataSourceParams): Promise<DataSourceParts> {
  const { config } = params;
  switch (config.DATA_SOURCE) {
    case 'postgres':
      return createPostgresParts(config);
    case 'local':
      return createLocalParts(config);
    case 'demo':
      return createDemoParts(config, params.demoDataPath);
  }
}
