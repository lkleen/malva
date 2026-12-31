import { Client } from 'pg';
import type {
  DatabaseConnectionSettings,
  DatabaseConnectionTestResponse,
} from '@malva/shared/contracts/user';
import { PG_TYPES, PgClientDb } from './database';
import { assertSchemaNotTooNew, inspectSchema } from './migrations/migration';
import type { SchemaInspection } from './migrations/migration';
import { userMigrations } from './migrations/user';

/** Connection parameters for testDatabaseConnection. */
export interface DatabaseConnectionTarget extends DatabaseConnectionSettings {
  readonly password: string;
}

const CONNECT_TIMEOUT_MS = 5000;

/** The error text with every occurrence of the password masked. */
function maskPassword(message: string, password: string): string {
  return password.length === 0 ? message : message.split(password).join('***');
}

/**
 * Tests a database connection: connects with a 5-second timeout, inspects the schema, and
 * disconnects. A failing connection answers `ok: false` with the error text, the password masked.
 * The caller checks the host against `ALLOWED_DB_HOSTS` before calling this.
 *
 * @throws SchemaTooNewError when the database holds a newer Malva schema than this server knows.
 */
export async function testDatabaseConnection(
  target: DatabaseConnectionTarget,
): Promise<DatabaseConnectionTestResponse> {
  const client: Client = new Client({
    host: target.host,
    port: target.port,
    database: target.name,
    user: target.user,
    password: target.password,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    query_timeout: CONNECT_TIMEOUT_MS,
    types: PG_TYPES,
  });
  // A connection error after `connect()` would otherwise crash the process as unhandled.
  client.on('error', (): void => undefined);

  let inspection: SchemaInspection;
  try {
    await client.connect();
    inspection = await inspectSchema(new PgClientDb(client));
  } catch (error: unknown) {
    const message: string = error instanceof Error ? error.message : String(error);
    return { ok: false, schema: null, error: maskPassword(message, target.password) };
  } finally {
    // Ending a client whose connect failed may reject too; the test's answer is already decided.
    await client.end().catch((): void => undefined);
  }
  assertSchemaNotTooNew(inspection, userMigrations);
  return { ok: true, schema: inspection.state, error: null };
}
