import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import type { UserDatabaseSettings, UserDatabaseTestResponse } from '@malva/shared/contracts/user';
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
import { LocalUserDatabases } from './db/local-user-databases';
import { appMigrations } from './db/migrations/app';
import { applyMigrations } from './db/migrations/migration';
import type { UserDatabases } from './db/user-databases';
import { UserPools } from './db/user-pools';
import { createDemoDatabase } from './demo/demo-database';
import { DemoUserDatabases } from './demo/demo-user-databases';
import { getLogger } from './logging/logger';
import { runOutsideTrace } from './logging/trace-context';
import { PostgresAppUserRepository } from './repositories/app-user';
import type { AppUserDatabaseRecord, AppUserRepository } from './repositories/app-user';
import { createRepositories } from './repositories/create-repositories';
import type { Repositories } from './repositories/repositories';

/** Everything that differs between the three data sources. */
export interface DataSourceParts {
  readonly repositories: Repositories;
  readonly databases: UserDatabases;
  /**
   * The server key instance (`CREDENTIALS_KEY`): it encrypts the users' database passwords
   * (`postgres`) and the stored bank PINs (`postgres`, `local`). Demo data stores neither, so there
   * it holds a random key that lives only as long as the process.
   */
  readonly crypto: CredentialCrypto;
  /** For `/api/user/database`: the hosts users may name; none with local/demo data. */
  readonly allowedDbHosts: readonly AllowedDbHost[];
  /** For `/api/user/database`; with local/demo data the router answers `409` before calling it. */
  readonly testDatabase: (target: DatabaseConnectionTarget) => Promise<UserDatabaseTestResponse>;
}

export interface DataSourceParams {
  readonly config: Config;
  /** The demo data file; read only with `DATA_SOURCE=demo` (`demoDataFilePath()` in the server). */
  readonly demoDataPath: string;
}

/**
 * The app users of local/demo mode: there is no app database, and no user can save settings
 * (`/api/user/database` answers `409 local-mode`/`demo-mode` before saving).
 */
class NoAppUserRepository implements AppUserRepository {
  constructor(private readonly dataSource: 'local' | 'demo') {}

  async getDatabase(): Promise<AppUserDatabaseRecord | null> {
    return null;
  }

  async isDatabaseUsedByOther(): Promise<boolean> {
    return false;
  }

  async saveDatabase(): Promise<void> {
    throw new Error(`No database settings can be saved with DATA_SOURCE=${this.dataSource}`);
  }

  async listUsersWithDatabase(): Promise<string[]> {
    return [];
  }
}

/** The process-lifetime key of demo mode, where nothing is encrypted. */
function throwawayCrypto(): CredentialCrypto {
  return new CredentialCrypto(randomBytes(32));
}

function refuseTest(what: string): (target: UserDatabaseSettings) => Promise<never> {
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
  // The app database holds only `app_users`; each user's tables are created on their own
  // database when its pool is first used (see `db/user-pools.ts`).
  await applyMigrations(appDb, appMigrations, 'app_schema_migrations');

  const crypto: CredentialCrypto = new CredentialCrypto(config.CREDENTIALS_KEY);
  const repositories: Repositories = createRepositories(new PostgresAppUserRepository(appDb));
  return {
    repositories,
    databases: new UserPools({
      crypto,
      allowedHosts: config.ALLOWED_DB_HOSTS,
      appUsers: repositories.appUsers,
    }),
    crypto,
    allowedDbHosts: config.ALLOWED_DB_HOSTS,
    testDatabase: testDatabaseConnection,
  };
}

async function createLocalParts(config: LocalConfig): Promise<DataSourceParts> {
  const [allowedUser] = config.ALLOWED_USERS;
  if (allowedUser === undefined || config.ALLOWED_USERS.length !== 1) {
    throw new Error('DATA_SOURCE=local requires exactly one ALLOWED_USERS entry');
  }
  getLogger().info('Opening the local database');
  return {
    repositories: createRepositories(new NoAppUserRepository('local')),
    databases: await LocalUserDatabases.open(config.LOCAL_DB_DIR, allowedUser),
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
  const demoDb: Db = await createDemoDatabase(demoDataPath);
  getLogger().info('Demo data: changes stay in memory and are lost on restart');
  return {
    repositories: createRepositories(new NoAppUserRepository('demo')),
    databases: new DemoUserDatabases(demoDb, config.ALLOWED_USERS),
    crypto: throwawayCrypto(),
    allowedDbHosts: [],
    testDatabase: refuseTest('with the demo data'),
  };
}

/** Builds the repositories and databases of the configured `DATA_SOURCE`. */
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
