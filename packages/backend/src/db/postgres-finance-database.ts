import { Pool } from 'pg';
import type { DatabaseConnectionSettings } from '@malva/shared/contracts/user';
import { isDbHostAllowed } from '../config/config';
import type { AllowedDbHost } from '../config/config';
import { getLogger } from '../logging/logger';
import { runOutsideTrace } from '../logging/trace-context';
import type {
  DatabaseConnectionRecord,
  DatabaseConnectionRepository,
} from '../repositories/database-connection';
import type { DatabaseConnectionTarget } from './connection';
import type { CredentialCrypto } from './credential-crypto';
import { PG_TYPES, PgDb, runWithUserContext } from './database';
import type { Db } from './database';
import type { FinanceDatabase, FinanceDatabaseLookup } from './finance-database';
import {
  SchemaTooNewError,
  applyMigrations,
  assertSchemaNotTooNew,
  inspectSchema,
} from './migrations/migration';
import type { SchemaInspection } from './migrations/migration';
import { userMigrations } from './migrations/user';

export interface PostgresFinanceDatabaseOptions {
  /** The server key instance; decrypts the stored database password. */
  readonly crypto: CredentialCrypto;
  readonly allowedHosts: readonly AllowedDbHost[];
  /** Where the connection is stored. */
  readonly databaseConnection: Pick<DatabaseConnectionRepository, 'get'>;
  /** Opens the database; `openFinancePool` unless a spec injects a fake. */
  readonly openDatabase?: (target: DatabaseConnectionTarget) => Db;
}

/** A `pg` pool on the finance database, with the app's type parsers. */
export function openFinancePool(target: DatabaseConnectionTarget): Db {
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
    runOutsideTrace((): void => getLogger().error({ err }, 'Finance database pool error'));
  });
  return new PgDb(pool);
}

interface PoolEntry {
  readonly db: Db;
  readonly settings: DatabaseConnectionSettings;
  readonly version: number;
  /** The memoised migrations; reset to `null` when it fails, so the next request retries. */
  ensured: Promise<void> | null;
}

/**
 * Refuses a database that holds other tables or a newer Malva schema, then applies the
 * migrations.
 *
 * @throws SchemaTooNewError for a newer Malva schema.
 */
async function ensureMigrations(db: Db): Promise<void> {
  const inspection: SchemaInspection = await inspectSchema(db);
  if (inspection.state === 'other') {
    throw new Error('The database holds other tables and is not a Malva database');
  }
  assertSchemaNotTooNew(inspection, userMigrations);
  await applyMigrations(db, userMigrations);
}

/**
 * One lazily created pool on the PostgreSQL database an owner configured.
 *
 * The pool carries `database_connection.version`: a save raises the version, so the next lookup
 * replaces the pool (and ends the old one). The pool is chosen and stored synchronously after the
 * row is read, so two concurrent first requests share one pool and one migration run. A lookup that
 * read an older row than the cached pool's keeps the newer pool, and one whose read was overtaken by
 * `invalidate` reads again, so it never reopens the database that was just replaced.
 */
export class PostgresFinanceDatabase implements FinanceDatabase {
  private entry: PoolEntry | null = null;
  /** Counts the `invalidate` calls. */
  private generation = 0;

  constructor(private readonly options: PostgresFinanceDatabaseOptions) {}

  /** The database, ready to use; re-checks the allowlist before creating a pool. */
  async acquire(): Promise<FinanceDatabaseLookup> {
    const record: DatabaseConnectionRecord | null = await this.readConnection();
    if (record === null) return { status: 'unconfigured' };
    const overtaken: boolean = this.entry !== null && this.entry.version > record.version;
    if (!overtaken && !isDbHostAllowed(this.options.allowedHosts, record.settings)) {
      getLogger().warn('Refused the database: its host is not on ALLOWED_DB_HOSTS any more');
      this.dropEntry();
      return { status: 'host-not-allowed' };
    }
    const entry: PoolEntry = this.entryFor(record);
    try {
      await this.ensure(entry);
    } catch (error: unknown) {
      if (error instanceof SchemaTooNewError) {
        getLogger().warn(
          { schemaVersion: error.version, latestKnown: error.latestKnown },
          'Refused the database: its schema is newer than this version of Malva',
        );
        return { status: 'schema-too-new' };
      }
      throw error;
    }
    return { status: 'configured', database: { db: entry.db, settings: entry.settings } };
  }

  /** Whether a usable database is set up; opens no pool. */
  async status(): Promise<'configured' | 'unconfigured'> {
    const record: DatabaseConnectionRecord | null = await this.options.databaseConnection.get();
    return record !== null && isDbHostAllowed(this.options.allowedHosts, record.settings)
      ? 'configured'
      : 'unconfigured';
  }

  /** Drops and ends the pool, after the connection was saved. */
  invalidate(): void {
    this.generation += 1;
    this.dropEntry();
  }

  /** The stored connection, read again when `invalidate` was called during the read. */
  private async readConnection(): Promise<DatabaseConnectionRecord | null> {
    for (;;) {
      const generation: number = this.generation;
      const record: DatabaseConnectionRecord | null = await this.options.databaseConnection.get();
      if (generation === this.generation) return record;
    }
  }

  private dropEntry(): void {
    const entry: PoolEntry | null = this.entry;
    if (entry === null) return;
    this.entry = null;
    this.end(entry);
  }

  private entryFor(record: DatabaseConnectionRecord): PoolEntry {
    if (this.entry !== null && this.entry.version >= record.version) return this.entry;
    this.dropEntry();

    const open: (target: DatabaseConnectionTarget) => Db =
      this.options.openDatabase ?? openFinancePool;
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
    this.entry = entry;
    return entry;
  }

  private ensure(entry: PoolEntry): Promise<void> {
    if (entry.ensured !== null) return entry.ensured;
    // Shared by every request that waits for it, so it runs for nobody in particular.
    const ensured: Promise<void> = runWithUserContext(
      { user: null, database: entry.db },
      (): Promise<void> => ensureMigrations(entry.db),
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
      getLogger().error({ err }, 'Ending an old finance database pool failed');
    });
  }
}
