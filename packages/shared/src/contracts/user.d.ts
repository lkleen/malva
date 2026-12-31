/**
 * Who may do what, and which database Malva works on. The identity is the username the
 * authenticating proxy asserts; Malva stores only that name and the role. One installation has one
 * finance database, shared by all its users. Roles and the connection are in the app database
 * (`DB_*`), in `app_users` and `database_connection`.
 *
 * Passwords are write-only: sent when set, stored encrypted, never returned.
 *
 * Declared here once and imported by both packages; never re-declare it on either side.
 */

/**
 * What a user may do; each role includes the ones after it.
 * - `owner` — also the database connection, imports, bank connections and other users' roles;
 * - `editor` — also changes transactions, categories, account types and tax sections, and starts a
 *   sync of an existing bank connection;
 * - `viewer` — sees everything and has their own settings.
 */
export type Role = 'owner' | 'editor' | 'viewer';

/** `GET /api/me`, for every signed-in user, also without a role. */
export interface Me {
  readonly user: string;
  /** `null`: no access yet. Until the database is set up, only `INITIAL_OWNER` is `owner`. */
  readonly role: Role | null;
  /** Whether the user asked for access and no owner has answered yet; `false` with a role. */
  readonly accessRequested: boolean;
  /** Whether the installation has a usable database connection. */
  readonly database: 'configured' | 'unconfigured';
  /**
   * Where the data lives, as the server was started (`DATA_SOURCE`): `postgres` — a PostgreSQL
   * database, configured in setup; `local` — one embedded database in a local folder, fixed by the
   * server; `demo` — the bundled demo data in memory, changes are lost on restart. Users and the
   * database connection can be managed only with `postgres`.
   */
  readonly dataSource: DataSource;
}

/**
 * One entry of `GET /api/users` (owners only): a user with a role, or an open access request
 * (`role: null`). `requestedAt` is an ISO timestamp, `null` for a user who never asked.
 */
export interface AppUser {
  readonly username: string;
  readonly role: Role | null;
  readonly requestedAt: string | null;
}

/**
 * Body of `PUT /api/users/:username` — `204`: grants or changes the role. `404` `unknown-user` when
 * there is neither a user nor a request of that name; `409` `last-owner` when it would leave no
 * owner. `DELETE /api/users/:username` declines a request or removes a user, with the same errors.
 */
export interface UserRoleRequest {
  readonly role: Role;
}

/** Where the PostgreSQL database is. `host` must be on the operator's `ALLOWED_DB_HOSTS`. */
export interface DatabaseConnectionSettings {
  readonly host: string;
  readonly port: number;
  readonly name: string;
  readonly user: string;
}

/** The stored settings; the password itself is never returned. */
export interface DatabaseConnection extends DatabaseConnectionSettings {
  readonly passwordSet: boolean;
}

/**
 * `GET /api/database` (owners only). `database` is `null` until set up. `allowedHosts`: the
 * operator's allowlist (`host` or `host:port` entries), for the host field.
 */
export interface DatabaseConnectionResponse {
  readonly database: DatabaseConnection | null;
  readonly allowedHosts: readonly string[];
}

/**
 * Body of `PUT /api/database` (owners only) — `204`. `password` is required the first time; omitted
 * later keeps the stored one. `400` `host-not-allowed`. The connection is tested before it is saved;
 * a failing one, or a database holding other tables (`schema: 'other'`), answers `400` with
 * `DatabaseConnectionTestResponse`; a database with a newer Malva schema than this server knows
 * answers `409` `schema-too-new`. On success Malva creates or updates its tables in the database.
 */
export interface DatabaseConnectionUpdateRequest extends DatabaseConnectionSettings {
  readonly password?: string;
}

/** Body of `POST /api/database/test`; `password` omitted = the stored one. */
export type DatabaseConnectionTestRequest = DatabaseConnectionUpdateRequest;

/**
 * `200` body of `POST /api/database/test`. `schema` (`null` when the connection failed): `empty` —
 * no tables, Malva creates its own when saved; `malva` — a Malva database, used as it is; `other` —
 * other tables, refused. `error`: why the connection failed, `null` when `ok`.
 */
export interface DatabaseConnectionTestResponse {
  readonly ok: boolean;
  readonly schema: DatabaseSchemaState | null;
  readonly error: string | null;
}

export type DatabaseSchemaState = 'empty' | 'malva' | 'other';

/** `DATA_SOURCE` of the server. */
export type DataSource = 'postgres' | 'local' | 'demo';

/**
 * Error body of the access, user and database routes:
 * - `access-required` (`403`) — the user has no role.
 * - `role-not-sufficient` (`403`) — the user's role does not allow this.
 * - `unknown-user` (`404`) — neither a user nor an access request has this name.
 * - `last-owner` (`409`) — the change would leave the installation without an owner.
 * - `database-not-configured` (`409`) — the database connection is not set up.
 * - `host-not-allowed` (`400`) — the host is not on `ALLOWED_DB_HOSTS`.
 * - `busy` (`409`) — an operation is in progress.
 * - `schema-too-new` (`409`) — the database was set up by a newer Malva version.
 * - `demo-mode` / `local-mode` (`409`) — the server runs on the demo data or on its local
 *   database; users and the database connection cannot be managed.
 */
export interface UserError {
  readonly error:
    | 'access-required'
    | 'role-not-sufficient'
    | 'unknown-user'
    | 'last-owner'
    | 'database-not-configured'
    | 'host-not-allowed'
    | 'busy'
    | 'schema-too-new'
    | 'demo-mode'
    | 'local-mode';
}
