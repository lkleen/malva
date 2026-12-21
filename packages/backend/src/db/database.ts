import { AsyncLocalStorage } from 'node:async_hooks';
import { types as pgTypes } from 'pg';
import type { ClientBase, CustomTypesConfig, Pool, PoolClient, QueryResult } from 'pg';
import type { PGlite, QueryOptions, Results, Transaction } from '@electric-sql/pglite';

/** The user context held in AsyncLocalStorage for the current request. */
export interface UserContext {
  readonly user: string;
  /** `null` on the routes that run without the user's database (`/api/me`, `/api/user/*`). */
  readonly database: Db | null;
}

const userContext: AsyncLocalStorage<UserContext> = new AsyncLocalStorage<UserContext>();

/**
 * Runs `fn` in a context where `currentUser()` and `getDb()` return the given user and database.
 * This is set once per request by the middleware.
 */
export function runWithUserContext<T>(context: UserContext, fn: () => T): T {
  return userContext.run(context, fn);
}

/** The signed-in user of the current request; throws when called outside a user context. */
export function currentUser(): string {
  const context: UserContext | undefined = userContext.getStore();
  if (context === undefined) {
    throw new DatabaseNotConfiguredError('No user context available');
  }
  return context.user;
}

/** The database of the current request; throws when called outside a user context. */
export function getDb(): Db {
  const context: UserContext | undefined = userContext.getStore();
  if (context === undefined || context.database === null) {
    throw new DatabaseNotConfiguredError('No database configured for this request');
  }
  return context.database;
}

/**
 * A database interface backed by PostgreSQL (`pg` pool) or PGlite. All queries use positional
 * placeholders (`$1`, `$2`, ...). Type parsers map `numeric` → JS number, `date` → `'YYYY-MM-DD'`
 * string, `timestamptz` / `timestamp` → ISO string, `int8` → number.
 */
export interface Db {
  /**
   * Query with result rows as objects. Each row is typed as `T`; the actual columns depend on the
   * query. The default `Record<string, unknown>` accepts any columns.
   */
  query<T extends object = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]>;

  /**
   * Query with result rows as arrays (`rowMode: 'array'`), columnar for compact transport. Used by
   * the transactions endpoint.
   */
  queryArrays(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ columns: string[]; rows: unknown[][] }>;

  /**
   * Execute a statement (INSERT, UPDATE, DELETE) and return the number of affected rows. For
   * UPDATE / DELETE this is the row count; for INSERT without RETURNING it is the inserted count.
   */
  execute(sql: string, params?: readonly unknown[]): Promise<number>;

  /**
   * Run `fn` in a transaction: `BEGIN`, then `fn` with a transaction-scoped `Db`, then `COMMIT` or
   * `ROLLBACK` on failure. The function's result is returned; an error rolls back and is rethrown.
   */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;

  /**
   * Close the connection (pool.end() / pglite.close()). Used at shutdown and when invalidating a
   * user's pool.
   */
  close(): Promise<void>;
}

/**
 * Thrown by `currentUser()` / `getDb()` when called outside a user context, or by repository
 * methods when the user has not configured their database yet.
 */
export class DatabaseNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseNotConfiguredError';
  }
}

/** PostgreSQL type OIDs we parse. */
const OID_INT8: number = 20;
const OID_DATE: number = 1082;
const OID_TIMESTAMP: number = 1114;
const OID_TIMESTAMPTZ: number = 1184;
const OID_NUMERIC: number = 1700;

/**
 * Type parsers for PostgreSQL results, applied to both `pg` and PGlite. Each gets the value in
 * Postgres's text format: numeric → number, date → the `'YYYY-MM-DD'` text as is (never a `Date`,
 * which would shift with the server's time zone), timestamps → ISO string, int8 → number.
 */
const TYPE_PARSERS: Readonly<Record<number, (value: string) => unknown>> = {
  [OID_INT8]: (value: string): number => Number(value),
  [OID_DATE]: (value: string): string => value,
  // Postgres's text format without a zone; read as UTC, so the value does not depend on the host.
  [OID_TIMESTAMP]: (value: string): string => new Date(`${value}Z`).toISOString(),
  [OID_TIMESTAMPTZ]: (value: string): string => new Date(value).toISOString(),
  [OID_NUMERIC]: (value: string): number => Number(value),
};

/**
 * The `types` of every `pg` pool and client: `TYPE_PARSERS` for text-format values, `pg`'s own
 * parsers for everything else. Pass it as `types` to `new Pool()` / `new Client()`; `pg` has no
 * per-pool registry to set it on afterwards.
 */
export const PG_TYPES: CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary'): unknown => {
    const parser: ((value: string) => unknown) | undefined = TYPE_PARSERS[oid];
    if (parser !== undefined && (format === undefined || format === 'text')) return parser;
    return format === undefined ? pgTypes.getTypeParser(oid) : pgTypes.getTypeParser(oid, format);
  }) as CustomTypesConfig['getTypeParser'],
};

/** The same parsers for PGlite, passed with every query. */
const PGLITE_PARSERS: NonNullable<QueryOptions['parsers']> = Object.fromEntries(
  Object.entries(TYPE_PARSERS).map(([oid, parser]) => [
    Number(oid),
    (value: string): unknown => parser(value),
  ]),
);

let savepointCounter: number = 0;

/** A unique savepoint name for a nested transaction. */
function nextSavepoint(): string {
  savepointCounter += 1;
  return `malva_sp_${savepointCounter}`;
}

/**
 * Runs `fn` inside a savepoint of an open transaction: released on success, rolled back to on
 * failure (the error is rethrown).
 */
async function withSavepoint<T>(tx: Db, fn: (tx: Db) => Promise<T>): Promise<T> {
  const savepoint: string = nextSavepoint();
  await tx.execute(`SAVEPOINT ${savepoint}`);
  try {
    const result: T = await fn(tx);
    await tx.execute(`RELEASE SAVEPOINT ${savepoint}`);
    return result;
  } catch (error: unknown) {
    await tx.execute(`ROLLBACK TO SAVEPOINT ${savepoint}`);
    throw error;
  }
}

/**
 * `Db` on a single `pg` client: a pool's client inside a transaction, or a standalone `Client`
 * (connection tests). `close()` does nothing: the owner releases or ends the client.
 */
export class PgClientDb implements Db {
  constructor(private readonly client: ClientBase) {}

  async query<T extends object = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]> {
    const result: QueryResult<T> = await this.client.query<T>(sql, params as unknown[]);
    return result.rows;
  }

  async queryArrays(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ columns: string[]; rows: unknown[][] }> {
    const result: QueryResult<unknown[]> = await this.client.query<unknown[]>({
      text: sql,
      values: params as unknown[],
      rowMode: 'array',
    });
    return { columns: result.fields.map((field) => field.name), rows: result.rows };
  }

  async execute(sql: string, params?: readonly unknown[]): Promise<number> {
    const result: QueryResult = await this.client.query(sql, params as unknown[]);
    return result.rowCount ?? 0;
  }

  /** Nested in the client's open transaction: a savepoint. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return withSavepoint(this, fn);
  }

  async close(): Promise<void> {
    // The owner of the client releases or ends it.
  }
}

/** `Db` on a `pg` pool; the pool must be created with `types: PG_TYPES`. */
export class PgDb implements Db {
  constructor(private readonly pool: Pool) {}

  async query<T extends object = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]> {
    const result: QueryResult<T> = await this.pool.query<T>(sql, params as unknown[]);
    return result.rows;
  }

  async queryArrays(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ columns: string[]; rows: unknown[][] }> {
    const result: QueryResult<unknown[]> = await this.pool.query<unknown[]>({
      text: sql,
      values: params as unknown[],
      rowMode: 'array',
    });
    return { columns: result.fields.map((field) => field.name), rows: result.rows };
  }

  async execute(sql: string, params?: readonly unknown[]): Promise<number> {
    const result: QueryResult = await this.pool.query(sql, params as unknown[]);
    return result.rowCount ?? 0;
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result: T = await fn(new PgClientDb(client));
      await client.query('COMMIT');
      client.release();
      return result;
    } catch (error: unknown) {
      try {
        await client.query('ROLLBACK');
        client.release();
      } catch (rollbackError: unknown) {
        // A client whose rollback failed is in an unknown state: destroy it, keep the first error.
        client.release(rollbackError instanceof Error ? rollbackError : true);
      }
      throw error;
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/** PGlite's `query` and `transaction`, shared by `PGlite` itself and its `Transaction`. */
type PgliteQueryable = Pick<PGlite, 'query'> | Transaction;

async function pgliteRows<T extends object>(
  target: PgliteQueryable,
  sql: string,
  params?: readonly unknown[],
): Promise<T[]> {
  const result: Results<T> = await target.query<T>(sql, params as unknown[], {
    parsers: PGLITE_PARSERS,
  });
  return result.rows;
}

async function pgliteArrays(
  target: PgliteQueryable,
  sql: string,
  params?: readonly unknown[],
): Promise<{ columns: string[]; rows: unknown[][] }> {
  const result: Results<unknown[]> = await target.query<unknown[]>(sql, params as unknown[], {
    rowMode: 'array',
    parsers: PGLITE_PARSERS,
  });
  return { columns: result.fields.map((field) => field.name), rows: result.rows };
}

async function pgliteExecute(
  target: PgliteQueryable,
  sql: string,
  params?: readonly unknown[],
): Promise<number> {
  const result: Results = await target.query(sql, params as unknown[], {
    parsers: PGLITE_PARSERS,
  });
  return result.affectedRows ?? 0;
}

/** `Db` on PGlite (in memory or in a folder). */
export class PgliteDb implements Db {
  constructor(private readonly pglite: PGlite) {}

  query<T extends object = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]> {
    return pgliteRows<T>(this.pglite, sql, params);
  }

  queryArrays(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ columns: string[]; rows: unknown[][] }> {
    return pgliteArrays(this.pglite, sql, params);
  }

  execute(sql: string, params?: readonly unknown[]): Promise<number> {
    return pgliteExecute(this.pglite, sql, params);
  }

  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return this.pglite.transaction((tx: Transaction): Promise<T> =>
      fn(new PgliteTransactionDb(tx)),
    );
  }

  async close(): Promise<void> {
    await this.pglite.close();
  }
}

/** `Db` inside a PGlite transaction; committed or rolled back by `PgliteDb.transaction`. */
class PgliteTransactionDb implements Db {
  constructor(private readonly tx: Transaction) {}

  query<T extends object = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]> {
    return pgliteRows<T>(this.tx, sql, params);
  }

  queryArrays(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ columns: string[]; rows: unknown[][] }> {
    return pgliteArrays(this.tx, sql, params);
  }

  execute(sql: string, params?: readonly unknown[]): Promise<number> {
    return pgliteExecute(this.tx, sql, params);
  }

  /** Nested in the open transaction: a savepoint. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return withSavepoint(this, fn);
  }

  async close(): Promise<void> {
    // The outer `transaction` commits or rolls back.
  }
}
