import { Pool } from 'pg';
import type { UserDatabaseSettings } from '@malva/shared/contracts/user';
import { isDbHostAllowed } from '../config/config';
import type { AllowedDbHost } from '../config/config';
import { getLogger } from '../logging/logger';
import { runOutsideTrace } from '../logging/trace-context';
import type { AppUserDatabaseRecord, AppUserRepository } from '../repositories/app-user';
import type { DatabaseConnectionTarget } from './connection';
import type { CredentialCrypto } from './credential-crypto';
import { PG_TYPES, PgDb, runWithUserContext } from './database';
import type { Db } from './database';
import {
  SchemaTooNewError,
  applyMigrations,
  assertSchemaNotTooNew,
  inspectSchema,
} from './migrations/migration';
import type { SchemaInspection } from './migrations/migration';
import { userMigrations } from './migrations/user';
import type { UserDatabaseLookup, UserDatabases } from './user-databases';

export interface UserPoolsOptions {
  /** The server key instance; decrypts the stored database passwords. */
  readonly crypto: CredentialCrypto;
  readonly allowedHosts: readonly AllowedDbHost[];
  /** Where each user's database settings are stored. */
  readonly appUsers: Pick<AppUserRepository, 'getDatabase' | 'listUsersWithDatabase'>;
  /** Opens the user's database; `openUserDatabasePool` unless a spec injects a fake. */
  readonly openDatabase?: (target: DatabaseConnectionTarget) => Db;
}

/** A `pg` pool on the user's database, with the app's type parsers. */
export function openUserDatabasePool(target: DatabaseConnectionTarget): Db {
  const pool: Pool = new Pool({
    host: target.host,
    port: target.port,
    database: target.name,
    user: target.user,
    password: target.password,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    types: PG_TYPES,
  });
  // An idle client's connection error is emitted on the pool; unhandled it would end the process.
  pool.on('error', (err: Error): void => {
    runOutsideTrace((): void => getLogger().error({ err }, 'User database pool error'));
  });
  return new PgDb(pool);
}

interface PoolEntry {
  readonly db: Db;
  readonly settings: UserDatabaseSettings;
  readonly version: number;
  /** The memoised migrations; reset to `null` when it fails, so the next request retries. */
  ensured: Promise<void> | null;
}

/**
 * Refuses a database that holds other tables or a newer Malva schema, then applies the user
 * migrations.
 *
 * @throws SchemaTooNewError for a newer Malva schema.
 */
async function ensureUserDatabaseMigrations(db: Db): Promise<void> {
  const inspection: SchemaInspection = await inspectSchema(db);
  if (inspection.state === 'other') {
    throw new Error('The database holds other tables and is not a Malva database');
  }
  assertSchemaNotTooNew(inspection, userMigrations);
  await applyMigrations(db, userMigrations);
}

/**
 * One lazily created pool per user, on that user's PostgreSQL database.
 *
 * The cache key is the username, the entry carries `app_users.db_version`: a save raises the
 * version, so the next lookup replaces the pool (and ends the old one). The entry is chosen and
 * stored synchronously after the row is read, so two concurrent first requests share one pool and
 * one migration run. A lookup that read an older row than the cached entry keeps the newer entry.
 */
export class UserPools implements UserDatabases {
  private readonly entries: Map<string, PoolEntry> = new Map<string, PoolEntry>();

  constructor(private readonly options: UserPoolsOptions) {}

  /** The user's database, ready to use; re-checks the allowlist before creating a pool. */
  async acquire(username: string): Promise<UserDatabaseLookup> {
    const record: AppUserDatabaseRecord | null = await this.options.appUsers.getDatabase(username);
    if (record === null) return { status: 'unconfigured' };
    if (!isDbHostAllowed(this.options.allowedHosts, record.settings)) {
      getLogger().warn('Refused a user database: its host is not on ALLOWED_DB_HOSTS any more');
      this.invalidate(username);
      return { status: 'host-not-allowed' };
    }
    const entry: PoolEntry = this.entryFor(username, record);
    try {
      await this.ensure(username, entry);
    } catch (error: unknown) {
      if (error instanceof SchemaTooNewError) {
        getLogger().warn(
          { schemaVersion: error.version, latestKnown: error.latestKnown },
          'Refused a user database: its schema is newer than this version of Malva',
        );
        return { status: 'schema-too-new' };
      }
      throw error;
    }
    return { status: 'configured', database: { db: entry.db, settings: entry.settings } };
  }

  /** Whether the user has a usable database set up; opens no pool. */
  async databaseStatus(username: string): Promise<'configured' | 'unconfigured'> {
    const record: AppUserDatabaseRecord | null = await this.options.appUsers.getDatabase(username);
    return record !== null && isDbHostAllowed(this.options.allowedHosts, record.settings)
      ? 'configured'
      : 'unconfigured';
  }

  /** Every user with a database set up (allowlist not yet checked; `acquire` does that). */
  listUsersWithDatabase(): Promise<string[]> {
    return this.options.appUsers.listUsersWithDatabase();
  }

  /** Drops and ends the user's pool, after the settings were saved. */
  invalidate(username: string): void {
    const entry: PoolEntry | undefined = this.entries.get(username);
    if (entry === undefined) return;
    this.entries.delete(username);
    this.end(entry);
  }

  private entryFor(username: string, record: AppUserDatabaseRecord): PoolEntry {
    const cached: PoolEntry | undefined = this.entries.get(username);
    if (cached !== undefined && cached.version >= record.version) return cached;
    if (cached !== undefined) this.end(cached);

    const open: (target: DatabaseConnectionTarget) => Db =
      this.options.openDatabase ?? openUserDatabasePool;
    const db: Db = open({
      ...record.settings,
      password: this.options.crypto.decrypt(record.password),
    });
    const entry: PoolEntry = {
      db,
      settings: record.settings,
      version: record.version,
      ensured: null,
    };
    this.entries.set(username, entry);
    return entry;
  }

  private ensure(username: string, entry: PoolEntry): Promise<void> {
    if (entry.ensured !== null) return entry.ensured;
    const ensured: Promise<void> = runWithUserContext(
      { user: username, database: entry.db },
      (): Promise<void> => ensureUserDatabaseMigrations(entry.db),
    );
    entry.ensured = ensured;
    // The caller gets the rejection; this only forgets it so the next lookup tries again.
    ensured.catch((): void => {
      if (entry.ensured === ensured) entry.ensured = null;
    });
    return ensured;
  }

  /** Ends a replaced pool in the background; this is the top level of that work, so it logs. */
  private end(entry: PoolEntry): void {
    entry.db.close().catch((err: unknown): void => {
      getLogger().error({ err }, 'Ending an old user database pool failed');
    });
  }
}
