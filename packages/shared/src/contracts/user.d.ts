/**
 * The signed-in user's own setup: which database they work on. The identity is the username the
 * authenticating proxy asserts; nothing else about the user is stored. One row per username in the
 * table `app_users`, in the app database (`DB_*`).
 *
 * Passwords are write-only: sent when set, stored encrypted, never returned.
 *
 * Declared here once and imported by both packages; never re-declare it on either side.
 */

/**
 * `GET /api/me`. `database`: whether the user has set up their database yet.
 */
export interface Me {
  readonly user: string;
  readonly database: 'configured' | 'unconfigured';
  /**
   * Where the data lives, as the server was started (`DATA_SOURCE`): `postgres` — the user's own
   * PostgreSQL database, configured in setup; `local` — one embedded database in a local folder,
   * fixed by the server; `demo` — the bundled demo data in memory, changes are lost on restart.
   * The database settings can be changed only with `postgres`.
   */
  readonly dataSource: DataSource;
}

/** Where the user's PostgreSQL database is. `host` must be on the operator's `ALLOWED_DB_HOSTS`. */
export interface UserDatabaseSettings {
  readonly host: string;
  readonly port: number;
  readonly name: string;
  readonly user: string;
}

/** The stored settings; the password itself is never returned. */
export interface UserDatabase extends UserDatabaseSettings {
  readonly passwordSet: boolean;
}

/**
 * `GET /api/user/database`. `database` is `null` until set up. `allowedHosts`: the operator's
 * allowlist (`host` or `host:port` entries), for the host field.
 */
export interface UserDatabaseResponse {
  readonly database: UserDatabase | null;
  readonly allowedHosts: readonly string[];
}

/**
 * Body of `PUT /api/user/database` — `204`. `password` is required the first time; omitted later
 * keeps the stored one. `400` `host-not-allowed`; `409` `database-in-use` when another user has the
 * database. The connection is tested before it is saved; a failing one, or a database holding
 * other tables (`schema: 'other'`), answers `400` with `UserDatabaseTestResponse`; a database with
 * a newer Malva schema than this server knows answers `409` `schema-too-new`. On success Malva
 * creates or updates its tables in the database.
 */
export interface UserDatabaseUpdateRequest extends UserDatabaseSettings {
  readonly password?: string;
}

/** Body of `POST /api/user/database/test`; `password` omitted = the stored one. */
export type UserDatabaseTestRequest = UserDatabaseUpdateRequest;

/**
 * `200` body of `POST /api/user/database/test`. `schema` (`null` when the connection failed):
 * `empty` — no tables, Malva creates its own when saved; `malva` — a Malva database, used as it
 * is; `other` — other tables, refused. `error`: why the connection failed, `null` when `ok`.
 */
export interface UserDatabaseTestResponse {
  readonly ok: boolean;
  readonly schema: DatabaseSchemaState | null;
  readonly error: string | null;
}

export type DatabaseSchemaState = 'empty' | 'malva' | 'other';

/** `DATA_SOURCE` of the server. */
export type DataSource = 'postgres' | 'local' | 'demo';

/**
 * Error body of the user routes:
 * - `database-not-configured` (`409`) — the user has not set up their database.
 * - `host-not-allowed` (`400`) — the host is not on `ALLOWED_DB_HOSTS`.
 * - `busy` (`409`) — an operation is in progress.
 * - `database-in-use` (`409`) — another user already uses this database (host, port, name).
 * - `schema-too-new` (`409`) — the database was set up by a newer Malva version.
 * - `demo-mode` / `local-mode` (`409`) — the server runs on the demo data or on its local
 *   database; the database settings cannot be tested or changed.
 */
export interface UserError {
  readonly error:
    | 'database-not-configured'
    | 'host-not-allowed'
    | 'busy'
    | 'database-in-use'
    | 'schema-too-new'
    | 'demo-mode'
    | 'local-mode';
}
