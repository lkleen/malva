/**
 * Importing an existing Hibiscus database (MariaDB/MySQL) into the user's Malva database. The
 * import is offered only while the Malva database is empty (no accounts, transactions or
 * categories); importing into a database that already holds data comes later.
 *
 * Declared here once and imported by both packages; never re-declare it on either side.
 */

/**
 * Where the Hibiscus database is. With `DATA_SOURCE=postgres` the host must be on the operator's
 * `ALLOWED_DB_HOSTS`; with `local` any host is allowed (the server runs on the user's own machine).
 * The password is used for this one request and never stored or logged.
 */
export interface HibiscusSource {
  readonly host: string;
  readonly port: number;
  readonly name: string;
  readonly user: string;
  readonly password: string;
}

/**
 * `GET /api/import/status`. `available`: an import may start now. Otherwise `reason` says why:
 * `not-empty` — the Malva database already holds accounts, transactions or categories;
 * `demo-mode` — the server runs on the demo data.
 */
export interface ImportStatus {
  readonly available: boolean;
  readonly reason: 'not-empty' | 'demo-mode' | null;
}

/** What a Hibiscus database holds, as far as the import is concerned. */
export interface HibiscusContents {
  readonly accounts: number;
  readonly transactions: number;
  readonly categories: number;
  /** The tables an earlier Malva (then "hibiscus-frontend") added; imported when present. */
  readonly taxSections: boolean;
  readonly taxTags: boolean;
  readonly settings: boolean;
}

/**
 * `200` body of `POST /api/import/hibiscus/test`: connects without importing. `contents` is
 * `null` when the connection failed or the Hibiscus tables (`konto`, `umsatz`, `umsatztyp`) are
 * missing; `error` says why, `null` when `ok`.
 */
export interface HibiscusTestResponse {
  readonly ok: boolean;
  readonly contents: HibiscusContents | null;
  readonly error: string | null;
}

/**
 * `200` body of `POST /api/import/hibiscus` (body: `HibiscusSource`): the rows written. The import
 * runs in one transaction on the Malva database, so it lands completely or not at all.
 * `skippedReferences`: category and account references that pointed at rows the Hibiscus database
 * no longer has, stored as `null`.
 */
export interface HibiscusImportResult {
  readonly accounts: number;
  readonly transactions: number;
  readonly categories: number;
  readonly taxSections: number;
  readonly taxTags: number;
  readonly settings: number;
  readonly skippedReferences: number;
}

/**
 * Error body of the import routes:
 * - `not-empty` (`409`) — the Malva database already holds data.
 * - `demo-mode` (`409`) — the server runs on the demo data.
 * - `busy` (`409`) — an import or a database change of this user is running.
 * - `host-not-allowed` (`400`) — the host is not on `ALLOWED_DB_HOSTS`.
 * - `source-failed` (`400`) — the Hibiscus database could not be read; `message` says why.
 */
export interface ImportError {
  readonly error: 'not-empty' | 'demo-mode' | 'busy' | 'host-not-allowed' | 'source-failed';
  readonly message?: string;
}
