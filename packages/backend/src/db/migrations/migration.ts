import { logger } from '../../logging/logger';
import type { Db } from '../database';

/** A database migration that creates or alters tables. */
export interface Migration {
  readonly version: number;
  readonly name: string;
  /**
   * Apply this migration in a transaction. The migrations runner calls this once per migration
   * and records it in the set's migrations table.
   */
  up(tx: Db): Promise<void>;
}

/**
 * Where a set of migrations is recorded. A user database records in `schema_migrations`, which is
 * also how `inspectSchema` recognises one; the app database records in `app_schema_migrations`, so
 * it can never pass for a user database.
 */
export type MigrationsTable = 'schema_migrations' | 'app_schema_migrations';

/** The state of a database schema. */
export type SchemaState = 'empty' | 'malva' | 'other';

/** The result of inspecting a database schema. */
export interface SchemaInspection {
  /**
   * `empty` = no tables in public; `malva` = a user database (has `schema_migrations`); `other` =
   * tables but no `schema_migrations` (also the app database).
   */
  readonly state: SchemaState;
  /** The latest applied migration version, or `null` when empty or other. */
  readonly version: number | null;
}

/**
 * Inspect a database schema to determine its state and version. Used before applying migrations
 * and when testing a database connection.
 */
export async function inspectSchema(db: Db): Promise<SchemaInspection> {
  // Check if any tables exist in the public schema
  const tables: { tablename: string }[] = await db.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
  );

  if (tables.length === 0) {
    return { state: 'empty', version: null };
  }

  // Check if schema_migrations exists
  const hasMigrations: boolean =
    tables.find((t) => t.tablename === 'schema_migrations') !== undefined;

  if (!hasMigrations) {
    return { state: 'other', version: null };
  }

  // Get the latest migration version
  const rows: { version: number }[] = await db.query<{ version: number }>(
    `SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1`,
  );

  const version: number = rows[0]?.version ?? null;
  return { state: 'malva', version };
}

/**
 * The database holds a Malva schema newer than the latest migration this server knows: it was set
 * up by a newer Malva version and is refused (`409 schema-too-new`), never migrated or used.
 */
export class SchemaTooNewError extends Error {
  constructor(
    readonly version: number,
    readonly latestKnown: number,
  ) {
    super(
      `Database schema version ${version} is newer than the latest known migration ${latestKnown}`,
    );
    this.name = 'SchemaTooNewError';
  }
}

/** The highest version of `migrations`; `0` when there are none. */
export function latestMigrationVersion(migrations: readonly Migration[]): number {
  return migrations.reduce(
    (latest: number, migration: Migration): number => Math.max(latest, migration.version),
    0,
  );
}

/** Throws `SchemaTooNewError` when the inspected schema is newer than `migrations` know. */
export function assertSchemaNotTooNew(
  inspection: SchemaInspection,
  migrations: readonly Migration[],
): void {
  const latestKnown: number = latestMigrationVersion(migrations);
  if (inspection.version !== null && inspection.version > latestKnown) {
    throw new SchemaTooNewError(inspection.version, latestKnown);
  }
}

/**
 * Apply migrations to a database. Each migration runs in its own transaction and is recorded in
 * `table` (default: the user database's `schema_migrations`) after success. Migrations are applied
 * in version order. If the database reports a newer version than the highest known migration,
 * `SchemaTooNewError` is thrown and nothing is applied.
 */
export async function applyMigrations(
  db: Db,
  migrations: readonly Migration[],
  table: MigrationsTable = 'schema_migrations',
): Promise<void> {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS ${table} (
      version INTEGER PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const applied: { version: number }[] = await db.query<{ version: number }>(
    `SELECT version FROM ${table} ORDER BY version`,
  );
  const appliedVersions: Set<number> = new Set<number>(applied.map((row) => row.version));
  const latestApplied: number | undefined = applied.at(-1)?.version;
  assertSchemaNotTooNew({ state: 'malva', version: latestApplied ?? null }, migrations);

  const sorted: Migration[] = [...migrations].sort(
    (a: Migration, b: Migration): number => a.version - b.version,
  );
  for (const migration of sorted) {
    if (appliedVersions.has(migration.version)) continue;

    logger.info({ version: migration.version, name: migration.name }, 'Applying migration');

    await db.transaction(async (tx: Db): Promise<void> => {
      await migration.up(tx);
      await tx.execute(`INSERT INTO ${table} (version, applied_at) VALUES ($1, now())`, [
        migration.version,
      ]);
    });
  }
}
