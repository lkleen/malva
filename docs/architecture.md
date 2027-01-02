# Architecture

## Packages

- `packages/backend` — Node 22 + Express + TypeScript. Owns the database access (PostgreSQL
  through `pg`, or an embedded PGlite; no ORM), the schema migrations and the forward-auth
  middleware. Serves the JSON API under `/api/*` and, in the
  production Docker image, the built frontend as static files.
  `src/server.ts` starts the process, `src/app.ts` builds the Express app.
- `packages/frontend` — Angular (CDK only, no Material) single-page app that consumes the API.
  All tables use the generic `<app-data-table>` component (`app/shared/components/data-table/`),
  which wraps PrimeNG's `p-table` with an ag-Grid-shaped API: raw rows, and column-owned lambdas
  (`valueGetter`, `valueFormatter`, `comparator`, `filterValueGetter`, `getQuickFilterText`)
  evaluated live, never materialised onto rows. Column sizing via `autoSizeStrategy`
  (`fitGridWidth` / `fitProvidedWidth` / `fitCellContents`) and drag-resize (default on, 'expand'
  mode) are done in pure CSS. Columns can be reordered by dragging their header (default on,
  `columnReorder` option), order kept for the session only. The component offers an ag-Grid-style
  `externalFilter` input (a caller-supplied predicate applied before table filters, resetting to
  page 1 on change) and two projection slots for additional filters: `[appDataTableToolbarStart]`
  before the search field and `[appDataTableToolbar]` after it. The `quickFilterText` input (ag-Grid's
  name) replaces the table's own search field: when non-null the field is hidden and the table filters
  with that text through the same path (tree-lenient in tree mode). The `density` input (default
  `normal`) renders as a `table-density-<id>` host class that `_primeng-table.scss` maps to the table
  tokens; tables without a chosen density (pickers, dialog previews) are Normal. With the
  `rowActivation` option one row can be the active one, apart from the ticked rows: a click or Enter
  emits `rowActivated`, the arrow keys move between the rows, and `activeRowId` marks it. Features are added to the component, never implemented per table. Theming goes
  through the CSS bridge in `styles/_primeng-table.scss`. The component optionally renders a tree
  via the `treeData` option (self-referencing parent-id style, built by `buildTree`); it renders
  PrimeNG's `p-treetable` instead of `p-table` and shares all column models and lambdas. Trees are
  fully expanded by default with expand-all/collapse-all controls (icon buttons with a tooltip at the end of the
  toolbar row; a page that owns the toolbar row, like the categories page, provides
  `DataTableToolbarOutlet` and the table attaches them, together with its projected
  `[appDataTableToolbar]` content, to that page's `cdkPortalOutlet` instead;
  nodes are updated in place by row id when `value` changes, so expansion survives data changes); the quick filter is lenient
  (keeping ancestors of matches), sorting and resizing work, and pagination is not available.
  In tree mode a column may set `aggFunc: 'sum'`: group nodes then show and sort by the sum of their
  descendant leaves' values (computed once per tree rebuild; throws outside tree mode). The pure
  `quickFilterMatches(row, columns, query)` (`data-table.defaults.ts`) reproduces the table's own
  quick filter for rows rendered elsewhere.
- `packages/launcher` — local CLI (`@malva/launcher`) for the release archives. Asks for
  demo data or the local database, starts the backend and a localhost forward proxy in front of it and opens
  the browser. See [Authentication](#authentication) and [Release packaging](#release-packaging).
- `packages/shared` — types-only API contracts, imported by both packages (see
  [Shared contracts](#shared-contracts)). No runtime code and no build step.

## Data sources

`DATA_SOURCE` (`postgres` | `local` | `demo`, required, deployment-scoped) picks where the data
lives. `src/data-source.ts` `createDataSource(...)` builds the parts; everything after it is
shared, including one set of repositories.

| Value      | App database (roles, connection)                                     | Finance database                                                                           |
| ---------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `postgres` | PostgreSQL from `DB_*`, tables `app_users` and `database_connection` | one shared database, entered by the owner in setup; its host must be on `ALLOWED_DB_HOSTS` |
| `local`    | none                                                                 | one embedded PGlite database in `LOCAL_DB_DIR`; the one user is `INITIAL_OWNER`            |
| `demo`     | none                                                                 | an in-memory PGlite, seeded from `demo-data/demo-data.json.gz` at startup                  |

- **`Db`** (`db/database.ts`) is the one database interface: `query`, `queryArrays` (rows as
  arrays, for the columnar transactions payload), `execute`, `transaction` (nested calls use
  savepoints) and `close`. `PgDb` (a `pg` pool), `PgClientDb` and `PgliteDb` implement it with `$1`
  placeholders. Both drivers parse the same way (`PG_TYPES` for `pg`): `numeric` and `int8` →
  number, `date` → `'YYYY-MM-DD'`, timestamps → ISO strings.
- **User context.** A request's user and role are resolved once, and the rest of the request runs
  inside an `AsyncLocalStorage` context. `getDb()` returns the installation's finance database, so
  the repositories take no database argument; without a database it throws
  `DatabaseNotConfiguredError`. `currentUser()` returns the request's username and throws when there
  is none (`UserContext.user` is `null` in scheduled work).
- **Repositories.** Each repository is an interface with one PostgreSQL implementation
  (`repositories/*.ts`), collected in `Repositories` by `createRepositories(appUsers)`. Routes and
  route specs only see the interfaces; route specs inject fakes through deps objects, repository
  specs run against a real in-memory PGlite (`db/test-db.ts`).
- **Domain errors.** `repositories/repository-errors.ts` has `DuplicateKeyError`,
  `MissingReferenceError` and `StillReferencedError`; `repositories/pg-errors.ts` maps the
  PostgreSQL codes (`23505`, `23503`, `23001`) and constraint names to them. Routes know no
  driver error codes.
- **`FinanceDatabase`** (`db/finance-database.ts`) gives the installation's finance database:
  `PostgresFinanceDatabase` (`db/postgres-finance-database.ts`) for `postgres`,
  `LocalFinanceDatabase` (`db/local-finance-database.ts`) for `local`, `DemoFinanceDatabase`
  (`demo/demo-finance-database.ts`) for `demo`.
- **Demo mode.** `DB_*`, `ALLOWED_DB_HOSTS` and `CREDENTIALS_KEY` are not used. The backend loads
  the demo data into an in-memory PGlite (`demo/demo-database.ts`, about a second) and serves it
  through the same repositories as production; changes are lost on restart. Every user shares that
  database, only `INITIAL_OWNER` has a role (owner), and there is no user management. The stored date presets start with a
  fixed range over the last 12 months of data (`demo/demo-date-presets.ts`), so an older download
  still opens on data. `/api/database` test and save answer `409` `demo-mode`. The frontend
  shows a "Demo data" badge and a read-only database tab.
- **Local mode.** For the launcher: one PGlite folder, migrated at startup, for `INITIAL_OWNER`, the
  only user, who is owner; `/api/database` test and save answer `409` `local-mode`.
- **Demo data file.** The backend build writes it from a deterministic story generator
  (`packages/backend/src/demo/generator/`): the invented Tobias Testmann from 2014 to the build
  date, about 25,000 transactions.

## Data model

Malva owns its schema. All users of an installation work on **one finance database**; with
`postgres` Malva creates its tables in an **empty** database the owner connects in setup (it never
runs `CREATE DATABASE`). Column names are English and the table keeps only the columns the app uses.

**Migrations** (`db/migrations/`) are TypeScript modules (`.sql` files are gitignored and not
copied by `tsc`), one transaction each, recorded in `schema_migrations`. The finance
migrations run once per pool, before its first use (memoised); the app migrations at startup. `inspectSchema` tells an `empty`
database, a `malva` one (it has `schema_migrations`) and an `other` one (tables, but no
`schema_migrations`); `other` is refused, and a database with a newer version than the server
knows raises `SchemaTooNewError` (`409` `schema-too-new`).

Tables of the finance database:

| Table               | Purpose                                                                                                                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accounts`          | Bank accounts: holder name, label, account number, IBAN/BIC, currency, current balance and its date, account category, `type`, its bank connection and the bank's account number/sub-account |
| `transactions`      | Bookings: dates, amount, balance, counterparty, one `purpose` text, SEPA and bank references, comment, category, `pending`                                                                   |
| `categories`        | Categories: self-referencing tree (`parent_id`), number, pattern (`is_regex`), `kind`, hex `color`, account scope, `skip_in_reports`                                                         |
| `tax_sections`      | User-maintained tax sections (code, name, form, guidance); the defaults and `St-0` are seeded by the first migration                                                                         |
| `category_tax_tags` | One tax tag per category; FKs to `categories.id` (cascade) and `tax_sections.code`                                                                                                           |
| `settings`          | Each user's settings: `username` and `key` (primary key) → JSON `value`                                                                                                                      |
| `bank_connections`  | FinTS logins (bank, server, user ID, TAN method), the PIN encrypted with `CREDENTIALS_KEY` (ciphertext, IV, tag), the bank's parameter data, sync interval, pause reason, last sync          |
| `sync_runs`         | History of a connection's syncs: trigger, start/end, status, new transactions, error code (cascade with the connection)                                                                      |
| `schema_migrations` | Applied migration versions                                                                                                                                                                   |

The app database (`postgres` only) has `app_users` (one row per username: its `role`, or `NULL` for an
open access request, and `requested_at`), `database_connection` (one row: the finance database's
connection settings and `version`), and its own `schema_migrations`.

Ids are identity columns (`generated by default`, so an import can keep source ids), amounts and
balances `numeric(15,2)`, dates `date`; `kind` is `'expense'`, `'income'` or `NULL` (any), `color`
is `#rrggbb` or `NULL` (no own colour). Foreign keys: `transactions.account_id` → `accounts`,
`transactions.category_id` → `categories` (`ON DELETE SET NULL`), `categories.parent_id` and
`categories.account_id`, `accounts.bank_connection_id` → `bank_connections` (`ON DELETE SET NULL`:
removing a connection keeps its accounts and transactions). A bank account is linked to one Malva
account per connection (`accounts_bank_account_unique`, `NULLS NOT DISTINCT`, so the finance database
needs PostgreSQL 15 or newer).

Write scope is the user's settings (date range presets, table densities per view), tax sections,
tax tags, categories (every column but `id`, via `POST`/`PUT /api/categories`; there is no
delete), and two user-maintained fields of `transactions`: `comment` and `category_id`, via
`PATCH /api/transactions/:id`. Both are written in one atomic `UPDATE ... WHERE` that only
succeeds while the row still holds the values the edit started from (`expected`, compared with
`IS NOT DISTINCT FROM`); otherwise the API answers `409`, e.g. when another tab changed it. Bulk
category assignment (`POST /api/transactions/assign-category`) writes only `category_id` and
only compares `comment`. It runs one `UPDATE ... WHERE` per row, in ascending id order, inside a
single DB transaction: if any row does not match its `expected` values, the whole batch is
rolled back and nothing is saved. The JSON body limit for this route is 10 MB (`server.ts`). No
other column of `transactions` is written by the API: the bank data (amount, dates, counterparty,
purpose) is imported, not edited. The CAMT import inserts new rows and replaces pending rows; it
never changes a stored booked row (see Bank sync). Category updates (`expected`/`next`) compare every column, in
one DB transaction with the category's tax tag, under the same `409` guard.

## API (v1)

All routes are under `/api` and require authentication (see below) — there is no unauthenticated
route in this app at all. `/api/me`, `/api/about` and `/api/access-request` work for every signed-in
user; every other route needs the minimum role in the last column (`access-required` `403` without a
role, `role-not-sufficient` `403` below it). Routes that read the finance database answer `409`
`{ error: 'database-not-configured' }` until the connection is saved. Request and response types are
in `packages/shared/src/contracts/user.d.ts`.

| Method & path                                 | Purpose                                                                                                                                                                                                                                                                                                                                                            | Role   |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| `GET /api/me`                                 | The authenticated identity: `role` (`null` without one), `accessRequested`, `database` (`configured` or `unconfigured`) and `dataSource` (`Me`)                                                                                                                                                                                                                    | any    |
| `GET /api/about`                              | The running version and build (`About`: `version`, the last release; `build` with `state` `release`, `commit` or `uncommitted`, or `null` when the commit is unknown). Needs no role and no finance database                                                                                                                                                       | any    |
| `POST /api/access-request`                    | Ask for access (no role yet); idempotent, `204`                                                                                                                                                                                                                                                                                                                    | any    |
| `GET /api/users`                              | Users with a role and open requests (`AppUser[]`)                                                                                                                                                                                                                                                                                                                  | owner  |
| `PUT /api/users/:username`                    | Grant or change a role (`UserRoleRequest`: `role`); `204`; `404` `unknown-user`; `409` `last-owner`                                                                                                                                                                                                                                                                | owner  |
| `DELETE /api/users/:username`                 | Decline a request or remove a user; `204`; `404` `unknown-user`; `409` `last-owner`                                                                                                                                                                                                                                                                                | owner  |
| `GET /api/database`                           | The finance database's connection settings (`DatabaseConnectionResponse`: `database`, `null` until saved, the password never returned) and the operator's `allowedHosts`                                                                                                                                                                                           | owner  |
| `PUT /api/database`                           | Save host, port, name, user and optionally the password (`DatabaseConnectionUpdateRequest`); the connection is tested first, and on success Malva creates or updates its tables; `204`; `400` `host-not-allowed`, a failed test, or a database holding other tables (`schema: 'other'`); `409` `schema-too-new`; `409` `busy` while an installation operation runs | owner  |
| `POST /api/database/test`                     | Test a connection without saving (`DatabaseConnectionTestResponse`: `ok`, `schema` — `empty`, `malva` or `other` —, `error`); `409` `schema-too-new`                                                                                                                                                                                                               | owner  |
| `GET /api/accounts`                           | List `accounts` rows, as stored (`AccountRow`)                                                                                                                                                                                                                                                                                                                     | viewer |
| `PUT /api/accounts/:id/type`                  | Set the account's `type` (`AccountTypeUpdateRequest`: `expected`, `next`; `null` = not set); `204`; `400` invalid id/body or unknown type; `404` no such account; `409` if the account no longer holds `expected`                                                                                                                                                  | editor |
| `GET /api/bank-connections`                   | The bank connections (`BankConnection[]`); never the PIN or the bank's parameter data, only `has_pin`. The only bank-connection route that works in demo mode; every other route below answers `409` `{ error: 'demo-mode' }` there                                                                                                                                | viewer |
| `GET /api/banks?q=`                           | Bank directory search by name, BLZ or BIC, at most 20 hits; `400` `invalid` unless `q` has 2–60 characters                                                                                                                                                                                                                                                         | owner  |
| `POST /api/bank-connections/setup`            | Start the add-connection wizard for the user (`BankConnectionSetupStartRequest`); one setup per user; answers the `BankConnectionSetupState`                                                                                                                                                                                                                       | owner  |
| `GET /api/bank-connections/setup`             | The current `BankConnectionSetupState` (`connecting`, `tan-method`, `tan`, `accounts`, `failed`); the wizard polls it while a bank dialog runs                                                                                                                                                                                                                     | owner  |
| `POST /api/bank-connections/setup/tan-method` | Choose the TAN method; answers the setup state                                                                                                                                                                                                                                                                                                                     | owner  |
| `POST /api/bank-connections/setup/tan`        | Answer the setup's TAN challenge (`TanAnswerRequest`); answers the setup state                                                                                                                                                                                                                                                                                     | owner  |
| `POST /api/bank-connections/setup/complete`   | Create the connection with the chosen accounts and sync settings; `201` with the `BankConnection`                                                                                                                                                                                                                                                                  | owner  |
| `DELETE /api/bank-connections/setup`          | Cancel the setup; `204`                                                                                                                                                                                                                                                                                                                                            | owner  |
| `GET /api/bank-connections/:id/tan-methods`   | The TAN methods stored from the bank's parameter data                                                                                                                                                                                                                                                                                                              | owner  |
| `PUT /api/bank-connections/:id/settings`      | Change the connection's settings (`BankConnectionSettingsRequest`); answers the `BankConnection`                                                                                                                                                                                                                                                                   | owner  |
| `PUT /api/bank-connections/:id/pin`           | Store the PIN encrypted for automatic sync; `204`                                                                                                                                                                                                                                                                                                                  | owner  |
| `DELETE /api/bank-connections/:id/pin`        | Forget the stored PIN; `204`                                                                                                                                                                                                                                                                                                                                       | owner  |
| `GET /api/bank-connections/:id/accounts`      | The bank's accounts as proposals, from the stored account data (UPD)                                                                                                                                                                                                                                                                                               | owner  |
| `PUT /api/bank-connections/:id/accounts`      | Change which bank accounts are linked to Malva accounts; `204`                                                                                                                                                                                                                                                                                                     | owner  |
| `POST /api/bank-connections/:id/sync`         | "Sync now" (`SyncNowRequest`, optional `pin` for a connection without a stored one); starts a manual run in the background, `202`; `409` `busy` while a run of the connection is going                                                                                                                                                                             | editor |
| `GET /api/bank-connections/:id/sync`          | The running sync (`ConnectionSyncState`): `running`, `run_id` (the running run, else the last), the open TAN challenge, if any, and the run's `messages` (Malva's steps and the bank's texts)                                                                                                                                                                      | editor |
| `POST /api/bank-connections/:id/sync/tan`     | Answer the running manual sync's TAN challenge (`TanAnswerRequest`)                                                                                                                                                                                                                                                                                                | editor |
| `GET /api/bank-connections/:id/runs`          | The 20 most recent `sync_runs` of the connection (`SyncRun[]`); `404` no such connection                                                                                                                                                                                                                                                                           | viewer |
| `DELETE /api/bank-connections/:id`            | Delete the connection; `204`                                                                                                                                                                                                                                                                                                                                       | owner  |
| `GET /api/transactions`                       | Every `transactions` row, as stored, unfiltered and unpaged — columnar (`TransactionsResponse`)                                                                                                                                                                                                                                                                    | viewer |
| `PATCH /api/transactions/:id`                 | Change `comment` and/or `category_id` (`TransactionUpdateRequest`: `expected`, `next`); `204`; `400` invalid id/body or unknown category; `404` no such row; `409` if the row no longer holds `expected`                                                                                                                                                           | editor |
| `POST /api/transactions/assign-category`      | Set `category_id` on 1–10,000 selected rows (`TransactionAssignRequest`: `items` of `{ id, expected: { comment, category_id } }`, `category_id`); one DB transaction, all-or-nothing; `204`; `400` invalid body or unknown category; `409` `{ error: 'conflict', conflictIds }` if any row no longer holds its `expected`, nothing saved                           | editor |
| `GET /api/categories`                         | List `categories` rows, as stored (`CategoryRow`)                                                                                                                                                                                                                                                                                                                  | viewer |
| `POST /api/categories`                        | Create a `categories` row (`CategoryCreateRequest`: every column but `id` plus `taxTag`, zod-validated); answers `201` with the created `CategoryRow` as stored; `400` invalid body, unknown parent/account or unknown tax section                                                                                                                                 | editor |
| `PUT /api/categories/:id`                     | Change every editable column (`CategoryUpdateRequest`: `expected`, `next`, `taxTag`); one DB transaction with the tag; `204`; `400` invalid body, unknown parent/account, or `{ error: 'cycle' }` when the new parent is the category itself or one of its descendants; `404` no such row; `409` if the row or its tag no longer holds `expected`                  | editor |
| `GET /api/settings/date-presets`              | User's date presets; defaults if not stored                                                                                                                                                                                                                                                                                                                        | viewer |
| `PUT /api/settings/date-presets`              | Save whole preset list (zod-validated); answers `204`                                                                                                                                                                                                                                                                                                              | viewer |
| `DELETE /api/settings/date-presets`           | Restore defaults; answers `204`                                                                                                                                                                                                                                                                                                                                    | viewer |
| `GET /api/settings/table-densities`           | User's stored density map (`TableDensities`, view → density); `{}` if not stored                                                                                                                                                                                                                                                                                   | viewer |
| `PUT /api/settings/table-densities`           | Save the whole map (zod-validated); answers `204`                                                                                                                                                                                                                                                                                                                  | viewer |
| `GET /api/tax-tags`                           | Every tax tag (`TaxTag[]`: `category_id`, `code`)                                                                                                                                                                                                                                                                                                                  | viewer |
| `GET /api/tax-sections`                       | Every tax section (`TaxSection[]`), ordered by code; never the built-in `St-0`                                                                                                                                                                                                                                                                                     | viewer |
| `POST /api/tax-sections`                      | Create a section (`TaxSection`, zod-validated); `201` with the section as stored; `400` invalid body or code; `409` `{ error: 'duplicate' }` when the code is taken                                                                                                                                                                                                | editor |
| `PUT /api/tax-sections/:code`                 | Change a section (`TaxSectionUpdateRequest`: `expected`, `next`; a new code carries its tags along); `204`; `400` invalid body or `:code` ≠ `expected.code`; `409` `conflict` (changed or gone) or `duplicate`                                                                                                                                                     | editor |
| `DELETE /api/tax-sections/:code`              | Delete a section; `204`; `404` no such section; `409` `{ error: 'in-use' }` while a category is tagged with it                                                                                                                                                                                                                                                     | editor |
| `GET /api/import/status`                      | Whether a Hibiscus import may start (`ImportStatus`): only while the database holds no accounts, transactions or categories; `reason` `not-empty` or `demo-mode` otherwise                                                                                                                                                                                         | owner  |
| `POST /api/import/hibiscus/test`              | Connect to a Hibiscus MariaDB without importing (`HibiscusSource` → `HibiscusTestResponse`: row counts and which old `hf_*` tables exist); `400` `host-not-allowed`                                                                                                                                                                                                | owner  |
| `POST /api/import/hibiscus`                   | Import it into the empty database in one transaction (`HibiscusImportResult`); `409` `not-empty`, `demo-mode` or `busy`; `400` `host-not-allowed` or `source-failed`                                                                                                                                                                                               | owner  |
| `POST /api/import/camt/preview`               | What importing CAMT files would do, nothing written (`StatementImportRequest` → `StatementPreviewResponse`: per statement the target account or `create`, period, entries, new, duplicates, pending); `400` `invalid-xml`, `unsupported-format`, `invalid-statement` with `file`; `409` `ambiguous-account`, `demo-mode`                                           | owner  |
| `POST /api/import/camt`                       | Import them in one transaction (`StatementImportResult`); same errors plus `409` `busy`                                                                                                                                                                                                                                                                            | owner  |

### Shared contracts

`packages/shared` declares the API request/response types once
(`@malva/shared/contracts/transactions`, `…/accounts`, `…/categories`); the backend
routes and repositories and the frontend `ApiService` both import them, so the two sides cannot
drift apart. They are authored as `.d.ts` files, which TypeScript type-checks but never emits, so
the package needs no build step and the backend's `dist/` layout is unchanged.

`GET /api/categories` returns `CategoryRow` rows: the `categories` columns as stored. `color` is
`#rrggbb` or `null` (no own colour, see [Category form](#category-form)). The category write routes use `CategoryEditableFields` (every column but `id`),
`CategoryCreateRequest`, `CategoryUpdateRequest` and `CategoryCycleError`, all declared in
`@malva/shared/contracts/categories`.

`GET /api/transactions` returns the `transactions` columns exactly as the DB has them
(`TransactionRow`: `account_id`, `counterparty_name`, `amount`, `purpose`, `category_id`, …). To
keep the payload small it is columnar (`TransactionsResponse`): the column names once in
`columns`, then each row as an array of its values in that order (`Db.queryArrays`, so the
backend does no per-row mapping; about 40% smaller than an array of objects).
`ApiService.getTransactions()` turns it back into `TransactionRow` objects, so everything past the
service sees plain rows. The API mirrors the tables one-to-one and neither renames nor derives
anything. The UI never displays a column name: every visible label (column headers included)
comes from the translations.

`GET /api/accounts` does the same for `accounts` (`AccountRow`). `holder_name` is the account
_holder_ (the same on every account of a person); an account's own label is `label`.
`type` (`checking`, `savings`, `credit_card`, `securities`, `loan`, `other`, or `NULL` = not set)
is the user's choice: imports leave it `NULL`, because neither Hibiscus nor the banks report a type
that can be trusted (comdirect reports every account as "Miscellaneous"). Malva may suggest one,
but only the user sets it — on the Accounts page, one dropdown per account.

The transactions table shows every meaningful `transactions` column as stored — the ids are the
only values it resolves: `account_id` to the account's holder, BIC, account number and label (four
plain columns looked up from `/api/accounts`) and `category_id` to the stored category's
root-to-leaf path (from `/api/categories`; not the pattern-matched category of the by-category
tab). `comment` is shown as stored and `pending` as yes/no. What the text columns contain differs
by account and over time (bank formats, imported history), so the table does not interpret them.

### Hibiscus import

`src/import/` imports an existing Hibiscus database on MariaDB/MySQL (`contracts/import.d.ts`).
It is offered only while the finance database is empty; importing into a database that already
holds data comes later, and so does H2, which will read Jameica's own export format rather than
the encrypted H2 file.

- **Reading** (`hibiscus-reader.ts`): one `mysql2` connection, a read-only session and one
  consistent-snapshot read-only transaction, `SELECT` only; the source is never changed. With
  `postgres` the host must be on `ALLOWED_DB_HOSTS`; with `local` any host is allowed. The
  password is used for the one request, masked in every error and never stored.
- **Mapping** (`hibiscus-mapping.ts`, pure): `konto` → `accounts`, `umsatz` → `transactions`,
  `umsatztyp` → `categories` under the English names. `purpose` is `zweck`, `zweck2` and `zweck3`
  joined without a separator (the lines are fixed-width splits; category matching always joined
  them that way); `pending` is flag bit 2; `kind` comes from `umsatztyp` 0/1; `color` is `#rrggbb`
  only when `customcolor = 1`; `skip_in_reports` is flag bit 1. Amounts are rounded to cents.
  References to rows the source no longer has are stored as `NULL` and counted
  (`skippedReferences`). The tables an earlier version of this app added (`hf_tax_section`,
  `hf_category_tax_tag`, `hf_user_setting`) are imported when present; of the settings only the
  keys this app knows, under the importing user's username.
- **Writing** (`import-service.ts`): everything is read and mapped first, then written in one
  transaction that re-checks emptiness under an exclusive lock, inserts in batches of 1,000, keeps
  the source ids and moves the identity sequences on. The installation is marked busy meanwhile,
  and a second import answers `409` `busy`.
- **Frontend** (`features/import/`): setup offers the import as an optional second step after the
  database (postgres); Settings → Import offers it later (also in `local` mode). Owners only. Both end with a
  full page load, so settings services loaded earlier start fresh.

### User settings

Each user's settings are stored in the `settings` table of the finance database, under the user's username. The
shared contract `@malva/shared/contracts/user-settings` defines the setting types.

**Date presets** (first setting): relative units like "current month" or fixed date ranges, each
named or auto-generated, the first preset auto-selected on page load. Defaults live only in the
backend (`DEFAULT_DATE_PRESETS`); the user is never "no presets", they always have at least the
defaults.

**Table density** (second setting): density is per view, not global. The shared types are
`TableViewId` (`'transactions-list' | 'transactions-by-category' | 'categories'`; the second has no
table any more and only names a view of the export) and `TableDensities`
(a partial map from view to `TableDensity`, one of `extra-compact | compact | normal | comfortable |
spacious`; a missing view is `normal`). The backend stores the whole map under one `settings` key.
The old single `table-density` setting is removed and never read. Frontend `TableDensityService` loads
the map once at app startup, exposes `densityFor(view)` and `save(view, density)`, and does not touch
`<html>`. The density is picked in the page's toolbar via `<app-density-picker [view]>`; each
`<app-data-table>` takes it as its `density` input (see the data table paragraph above).

All settings services (date presets, table densities) share the load-once / serial-write-queue /
confirmed-state-only logic via `UserSettingChannel<T>` (`core/services/user-setting-channel.ts`): reads
and writes go through these services, which load settings once at app startup, queue all writes through a single serial
channel (so the server receives them in order), and only surface confirmed state to the UI
(unsaved changes are not displayed).

### Shared data and filters

Root services in `core/finance/` hold what every page works on:

- **`FinanceStore`** is the only place that loads accounts, transactions and categories, and the only
  one that saves edits to them. A page calls `refresh()` when it opens: data already there stays
  visible while the new answer is on its way, so the pages also pick up what an automatic sync added.
  The end of a sync followed by this client reloads it (`BankConnectionsService`). A transaction edit
  mutates its row in place and bumps `revision`, because replacing rows would reset the table. A save
  that succeeds while a load is on its way starts that load again, since its answer may predate the
  save. It also derives what several pages need: `accountsById`, `categoriesById`,
  `categoryPathsById` and `categoryAssignment`.
- **`FilterStore`** holds the period, the excluded accounts, the category and the search, for as long as
  the app is open. The **period applies on every page** and is always the **booking date**, never the
  value date: for tax, a payment counts when it is booked on the account. It starts on the user's first
  preset and follows the chosen preset, also when that is changed in the settings; a typed or stepped
  range belongs to no preset. Accounts, category and search apply to the transactions only. The category
  is an id, which includes its subcategories, `'none'` for transactions without one, or `null`.
- **`SelectionStore`** holds the chosen account, bank connection, category and transaction (those panels show)
  and the ticked transactions. The active and the ticked transactions are apart: a click activates a row, its checkbox ticks it.

`category-sums.ts` (sums per category, subcategories included) and `history.ts` (income and expenses per
month) are pure functions the panels share.

**Unsaved input.** Whatever holds a draft registers it with `DraftGuard` (`core/drafts/`). Before a draft
would be lost, because another transaction is opened or the page is left (`draftGuard` on the route),
it asks: save, discard or keep editing. Closing the browser tab shows the browser's own question.

### Transactions page

The page at `/:locale/transactions` is a [docked view](#docked-views) (`TransactionsComponent`): the
table is its main panel, around it lie the panels of `TRANSACTIONS_LAYOUT` (`transactions.layout.ts`).
Opening the page refreshes the shared data. The addresses of the former tabs, `list` and `categories`,
lead to it.

**Toolbar.** The view toolbar (see [View frame](#view-frame)) has the period, the search (debounced
300 ms, so typing does not re-filter on every keystroke), "Export…", the density and the Panels menu.
While accounts are excluded or a category is chosen, a chip says so and takes that filter off, because the
panel that set it may be closed.

**`TransactionsStore`** is what the page adds to the shared stores (see [Shared data and
filters](#shared-data-and-filters)): `transactionColumns` (here because the search needs them),
`rowFilter` (computed predicate: accounts, booking date, category and search combined, `null` when
nothing restricts) and `filteredTransactions` (all rows minus the filter).

**Table** (`TransactionsListComponent`). Loads `[value]="finance.transactions()"`, sets
`[externalFilter]="store.rowFilter()"`, uses `quickFilter: false` (the search is the toolbar's) and
`autoSizeStrategy: fitCellContents` with an 82rem floor (cells single-line, table scrolls). Column
definitions include `valueGetter` lambdas resolving `account_id` to account details (holder, BIC,
number, label); values are computed live, not on rows. Sorts by value date (`value_date`) ascending by
default, ties broken by id ascending. Columns start with value date, amount, balance and purpose. The row
context menu (`TransactionMenu`) offers View, Edit, Assign and Create category; Edit and Assign show the
transaction panel with the focus on the comment or the category.

**Panels** (`features/panels/`), shared with the other views. The history and the list of recent
transactions take their accounts and category from `PANEL_SCOPE`: the shared filters, unless the view
provides another scope. The panels of this page:

- **Accounts** and **Categories** set the shared filters. The accounts panel shows balances and a total
  per currency, of the ticked accounts. The categories panel shows the sum of each category in the period
  and the chosen accounts, not narrowed by the search, and names categories with an invalid pattern.
- **Edit transaction** (`TransactionPanelComponent`) edits comment and category of the active
  transaction, or the category of all ticked ones. A transaction without a stored category shows the one
  its pattern match gives it, marked as assigned automatically; nothing is stored for it, and choosing a
  category stores it for this transaction. Its state is in `TransactionEditor`, which the view
  provides, so input survives closing the panel. A save sends the values the edit started from as
  `expected`; on `409` the input stays, and "Discard my change and show the current values" reloads.
- **History** charts income and expenses per month: the period, but at least 12 months, with the months
  of the period highlighted, and years from more than 36 months on. It follows accounts and category.

**Category assignment.** The category filter, the sums, the overview and the export by category use
Hibiscus's own assignment rule: stored `category_id` wins; when NULL or unknown, the first matching category by `number`
(empty first), then `name`, is used; when no category matches, the transaction is unassigned. A
category matches when its type and account scope fit and its pattern (if set) matches the
transaction's searchable fields. The `assignCategories()` function in `core/utils/category-matching.ts`
implements this exactly, including the comma-split non-regex patterns and full-match regex
(Java `matches()`, emulated with `^(?:pattern)$`). Grouping only — displayed values stay raw. This is
a documented exception to the transactions-table skill's "never interpret" rule, scoped to that
grouping logic only.

**Selection and bulk assign.** The table has a checkbox column for multi-row selection. The header checkbox
selects every row passing the shared filters, across all pages; Ctrl/Cmd-click toggles a row and
Shift-click selects a range. The selection is pruned to the rows passing the filters whenever they change,
and a bar below the table shows the count and sum with "Assign category…" and "Clear selection" (absent
while nothing is selected). While rows are ticked, the transaction panel assigns one category to all of
them in one request (`FinanceStore.assignCategory`, see the write scope above) and clears the ticks after
the save. Right-clicking a row inside a multi-row selection offers only Assign; right-clicking outside the
selection opens the single-row menu, whose Edit and Assign drop the ticks.

**Served but not displayed.** Five columns are served for category matching but not shown:
`counterparty_name2`, `purpose_code`, `mandate_id`, `creditor_id`, `customer_reference`. These (and the
displayed `comment`) appear in the assignment patterns as-is, used as searchable fields in
`core/utils/category-matching.ts`.

**Export** (`features/transactions/export/`). The dialog writes what passes the page's filters, as a list
or by category, each an `ExportSource` with its own remembered options. The list
(`transactions-list.component.ts`) follows the table's columns and order. The report by category
(`CategoryExportSource`, `category-report.ts`) reproduces Hibiscus's "Umsätze nach Kategorien": a tree of
categories with recursive sums, ordered by `number` then `name`, "Unassigned" last, with the transactions
as leaves, ordered by booking date descending then id. Categories with `skip_in_reports`, those below
them and their transactions are left out (`isSkippedInReports()` in `core/utils/category-report-flags.ts`,
shared with the overview).

### Accounts page

`/:locale/accounts` is a [docked view](#docked-views) (`ACCOUNTS_LAYOUT`). The main panel
(`AccountsListComponent`) lists the accounts grouped by bank connection, with the account type. Each
group has a status chip that links to the [Bank connections page](#bank-connections-page). Syncing,
notices and connection forms are not here. A click chooses an account for the panels around it:

- **Account details** shows the account as stored.
- **Recent transactions** and **History** are about the chosen account, else about all (`accountScope()`).

### Bank connections page

`/:locale/bank-connections` is a [docked view](#docked-views) (`BANK_CONNECTIONS_LAYOUT`), the "Banks"
entry of the navigation, above Accounts. Its toolbar has "Add bank connection" (owners; hidden while the
wizard runs) and the Panels menu. The main panel (`BankConnectionsListComponent`) has one card per
connection: bank name, status chip, "Sync now" (disabled while it runs) and a line with the user ID, the
number of accounts and the interval. The chosen card is marked. The page opens with the connection chosen before, else the first. Adding a connection replaces the cards
with the setup wizard (`setup-wizard/`), which runs inside the main panel. It ends on completion or
cancel, and when the user leaves the page. On completion the new connection is chosen and its first sync
is followed.

By default the **Connection panel** (`features/panels/connection-panel/`) is on the right and the
**Sync panel** (`features/panels/sync-panel/`) below, across the full width:

- **Sync panel** shows what the chosen connection needs: the PIN field with "Start sync", the TAN
  challenge, or the failure with "Sync again". Below it are the messages of the connection's last run,
  in a `role="log"` list: time, mark, Malva's step, and the bank's code and text under it. The messages
  stay until the next run or a server restart. Each account's line names the day it was fetched from, and
  a note above the list says why the days before the newest transaction are fetched every time.
  Viewers see connections but no sync messages.
- **Connection panel** shows the connection: PIN, TAN method and automatic sync, linked accounts, recent
  syncs, removal. Unsaved settings and links are in `ConnectionEditor`, which the view provides and
  `DraftGuard` watches.

A typed **PIN is never in a service**: it lives only in its field, in either panel, and is thrown away
when another connection is chosen.

Links `?connection=<id>&panel=sync` choose that connection and open the Sync panel once the list is
loaded, then remove their parameters. Choosing goes through `ConnectionEditor.select()`, so unsaved
input is asked about first. A link never starts a sync. Demo mode shows an explanatory empty state.

**Syncs in the frontend.** `BankConnectionsService` holds the connections and polls the runs this client
follows. When a run ends it keeps the final state, so the last messages stay in the Sync panel. `BankSyncs`
lives as long as the app and holds "Sync now", why a run failed, the PIN and TAN requests and the
announcements (`LiveAnnouncer`). It holds no PIN and no TAN. A PIN or TAN request never takes the focus
or switches the chosen connection. Other pages show it as a dot on the "Banks" navigation entry and as a
link in the status footer, which leads to this page. There is no sync overlay or dialog.

### Categories page

`/:locale/categories` is a [docked view](#docked-views) (`CATEGORIES_LAYOUT`). The main panel
(`CategoriesTableComponent`) shows the entire `categories` tree as a table, with the number and the sum of
each category's transactions in the period, those of its subcategories included (`CategoriesStore`). Every
other column is rendered as stored: `kind` is translated (expense, income, `NULL` = any), `account_id`
is resolved to the account label, the booleans `is_regex` and `skip_in_reports` show as yes/no, and the
`color` column as a swatch. In front of each name is the color the category is shown in (see
[Category form](#category-form)). The "Tax section" column shows each category's effective tax section
(inherited ones muted, "Not tax-relevant" for `St-0`). The toolbar has the period, the search (driving the
tree through `quickFilterText`), expand/collapse-all, the density for view `categories` and the Panels
menu. A click, or Edit in the row menu, chooses a category for the panels around it:

- **Edit category** (`category-panel/`): the category's form. `CategoryEditor`, provided by the view, holds
  it: untouched, the form follows what is stored; once changed it keeps the values it started from as
  `expected`. On `409` the input stays, and the current values can be loaded instead.
- **Transactions** (`category-transactions-panel/`): the recent transactions of the category, or the
  transactions its pattern matches. It turns to the matches when the form is changed.
- **Tax sections** (`tax-sections-panel/`), see [Tax sections and tags](#tax-sections-and-tags).

The category and the tax section being edited are separate drafts of `DraftGuard`: leaving one asks only
about that one, leaving the page about both.

### Category form

`CategoryFormState` (`features/categories/category-form/`) is one category being created or edited, apart
from the component that shows it; `CategoryForms` makes it. `<app-category-form>` covers every
`categories` column: name, parent (without the category itself and its descendants), pattern with the
regex flag, type, account, account category, number, colour, comment, the skip-in-reports flag, and the
tax section ("As parent category", a section, or "Not tax-relevant", with the chosen section's guidance
underneath).

A category without a `color` of its own is shown in that of its nearest ancestor with one
(`categoryColors()`, `FinanceStore.categoryColorsById`); only the own color is stored. Every place that
names a category in a list shows it with `<app-category-swatch>`, neutral when no color applies.

`<app-category-matches>` lists every transaction that the form's pattern, type and account scope match,
updated as you type (debounced 300 ms). Its status column shows "assigned here", "stored as ‹category›" or
"claimed first by ‹earlier category›"; the last is computed by running `assignCategories()` over the
hits with the form in place of the stored category (`matchesOf`). An invalid regex shows an inline error
and disables saving.

Both are used by the panels above and by the "New category" dialog (`CategoryDialogs`), which "Create
category" in the transactions table's row menu opens (single-row menu only), prefilled from the transaction
(`categoryDraftFrom`): name and pattern are the counterparty name with commas escaped, and the type
follows the amount's sign.

Saves go through `FinanceStore`, which puts the stored row into its `categories` signal so the trees and
the assignments recompute. Edits are protected by `expected` and `409`, like transaction edits.

### Tax sections and tags

**Tax tags live in `category_tax_tags`**, one row per tagged category, apart from the category's
own columns. (`categories.number` was ruled out: it is the first key of the matching order, so a
tag there would move pattern-matched payments out of the tagged category.) A tag is a section code or the built-in
`St-0` (not tax-relevant, stops inheritance); a category without its own tag inherits its nearest
tagged ancestor's (`effectiveTaxSection`, `core/tax/tax-sections.ts`).

**Sections are the user's data** in `tax_sections`: code, name, form and four guidance texts
(what belongs, what does not, receipts to keep, a note), declared once as `TaxSection` in
`@malva/shared/contracts/tax-tags`. The first migration seeds the German
defaults (`packages/backend/src/tax/tax-section-defaults.ts`) exactly once, so a deleted section
never comes back. The `St-0` row always
exists as the foreign key target and is never served, edited or deleted. The sections are maintained in
the tax sections panel (`features/categories/tax-sections-panel/`) through `TaxSectionsService`
(`core/services/tax-sections.service.ts`) and `/api/tax-sections`.

Integrity is enforced by the DB: `category_id` references `categories(id)` with `ON DELETE
CASCADE` (a deleted category takes its tag along), and `code` references `tax_sections(code)` with
`ON UPDATE CASCADE` (renaming a section's code carries its tags along) and `ON DELETE RESTRICT` (a
section in use cannot be deleted; the API answers `409` `in-use`).

A tag is saved only together with its category, in the category form: `POST`/`PUT
/api/categories` write the category and the tag in one DB transaction, and the update is guarded by
the tag the edit started from (`taxTag.expected`, read `FOR UPDATE`), so a tag changed elsewhere
answers `409` and nothing is saved (a section renamed in the panel next to the form is followed). After a save the form updates `TaxTagsService`
(`core/services/tax-tags.service.ts`, read via `GET /api/tax-tags`).

**Export filter.** The by-category export can be limited to chosen tax sections ("Only tax-relevant
categories" in the export dialog): `filterReportByTaxSections` (`features/transactions/export/
category-report.ts`) keeps the transactions of categories whose effective section is chosen, plus
their ancestor category rows for the tree, and drops the unassigned node; the chosen sections are
named in the export's scope lines.

### Bank sync

Built on CAMT against Malva's own schema (ADR 0004). The rule: the sync is **read-only** — it
fetches statements and balances and never sends an order to the bank. The former FinTS/MT940 sync
imitated Hibiscus (its checksums and tables); it is in the git history.

Two transports share one core in `packages/backend/src/statements/`:

- **CAMT upload** (available now): camt.052 account reports and camt.053 statements
  (`.001.02`–`.001.08`) exported from online banking, uploaded as XML text in JSON
  (`/api/import/camt`, 1–20 files; ZIP archives are not accepted). The frontend part is
  `features/import/camt-import/` on Settings → Import.
- **FinTS** (live): bank connections on their own page, a manual "Sync now" and an automatic
  interval; see "FinTS sync" below. It needs the DK product registration (2026-12-14). Its number
  is never in git: `fints/product-id.ts` resolves it at startup from `FINTS_PRODUCT_ID`
  (self-built deployments, their own registration) or from `dist/fints/product-id.embedded.json`,
  which only official release builds write (see [Release packaging](#release-packaging) and
  README.md, "FinTS product ID"). Neither means no FinTS sync.

Pieces:

- `statement.ts` — the transport-neutral `ParsedStatement` (account IBAN/BIC/holder/currency,
  `report` or `statement`, period, opening and booked closing balance, entries in document order)
  and `StatementError`.
- `camt-parser.ts` — `parseCamt(file)` with `fast-xml-parser`, one row per `Ntry`. The counterparty
  is the creditor for debits and the debtor for credits; `purpose` is the `Ustrd` lines
  concatenated; `NOTPROVIDED` references become `NULL`; `bank_reference` is the `AcctSvcrRef`.
  `transactions.balance` is a running balance from the opening balance, `NULL` without one.
- `statement-merge.ts` — stores one statement for one account inside the caller's transaction,
  after `LOCK TABLE transactions IN SHARE ROW EXCLUSIVE MODE`, so an upload and a sync of the same
  database cannot interleave. Within the window from the statement's earliest booking date to its
  end, a booked entry is a duplicate of a stored row with the same `bank_reference`; otherwise of a
  row with the same booking date, amount and counterparty account (upper case, no spaces). That
  fingerprint is counted as a multiset, so identical bookings on one day are kept, and it ignores
  the purpose, so rows imported from Hibiscus match too. Stored pending rows in the window are
  replaced by the report's pending entries (their comment and category are lost).
  `accounts.balance`/`balance_date` follow the closing balance unless a newer one is stored.
- `statement-service.ts` — preview and import. A statement goes to the one account with its IBAN;
  without one the account is created from the statement, several → `ambiguous-account`. An import
  is all files in one transaction, all-or-nothing, marked as an installation-wide operation (`busy`). Demo mode
  is refused.

#### FinTS sync

Under `packages/backend/src/`, with routes in `routes/bank-connections.ts` and `routes/banks.ts`
(see the API table). Demo mode refuses everything but the connection list.

- `fints/fints-session.ts` — the interface the services use; `fints/lib-fints-session.ts`
  implements it with `lib-fints`: camt statements via HKCAZ, credit cards via DKKKU, balances via
  HKSAL. It calls only the synchronize, TAN, balance and statement methods of the client;
  `lib-fints-session.spec.ts` fails the build when the file names any other client method.
  `fints/fake-bank.ts` is the spec double, never behind a runtime flag.
- `fints/library-console.ts` — `lib-fints` reports an answer it cannot read only on the console and
  then returns an empty list, or prints the bank's whole answer. Every library call runs through
  `runLibraryCall`, which prints nothing and turns such a complaint into `unreadable-answer`. The
  log line's `complaint` names the error class and stack frames, never the message, which can quote
  the answer.
- `network/ipv4-fallback.ts` — when a host's lookup fails temporarily (`EAI_AGAIN`), it is looked up
  again over IPv4 only; otherwise the Alpine image cannot reach Consorsbank behind a validating
  resolver.
- `fints/pending-tan-registry.ts` — open TAN challenges, keyed per setup or run. TANs and photoTAN
  images live in memory only. A challenge times out after 15 minutes; a decoupled one is polled
  by the session after the bank's delay, and an answer makes it ask at once.
- `bank-connections/setup-service.ts` — the add-connection wizard: one setup per user, in memory,
  which expires 15 minutes after the user's last activity. `connection-service.ts` serves the
  connection panel (TAN methods and accounts from the stored BPD/UPD, PIN, links).
- `bank-connections/sync-service.ts` — one run per connection at a time, whoever starts it (`busy`
  otherwise). The run's TAN challenge is keyed by the connection only, so an editor can answer the
  TAN of a run another user started. Each
  linked account is fetched from its newest booked transaction's date minus 10 days (without a
  booked transaction: all the bank has) and stored through `statement-merge.ts` in one
  transaction under the same table lock as the CAMT upload, so the two cannot interleave. A run
  is a `sync_runs` row; the last 50 per connection are kept. A TAN request in a scheduled run
  pauses the connection (`paused_reason` `tan-required`); a rejected PIN or login pauses it
  with `pin-rejected`, so a scheduled run never repeats it until the bank locks the login. A manual run lifts a pause.
- `bank-connections/sync-log.ts` — each connection's last run as `SyncMessage`s: Malva's steps
  (connecting, TAN requested and accepted, fetching and fetched per account, storing, done, failed with
  the error code and `trace_id`) and the bank's codes and texts. The session's `onBankAnswers` passes
  the bank's texts with the PIN and TANs removed by `redact()`. A bank message
  that repeats within one step is dropped, since app approval is polled. The log is in server memory, at most 200 messages per
  connection, lost on restart and cleared when the connection is removed. Bank texts are never logged
  or stored in the database; only the sync state (`GET /api/bank-connections/:id/sync`) and the TAN
  answer route return them, to editors and owners.
- `bank-connections/scheduler.ts` — a 1-minute tick over the connections of the one finance database
  (not over users). A connection is due when its interval has
  passed since the last successful sync (any trigger). It skips connections with the interval
  `off`, paused ones and ones without a stored PIN, runs at most 4 scheduled runs per rolling 24
  hours and does not retry within an hour. It does not start in demo mode or without a product ID.
  Each tick has its own trace id.
- **Failures** — logged with the code and the bank's numeric return codes, never its texts. A failed
  sync or setup shows its error code and the `trace_id` of the request that failed; a failed setup
  carries the `trace_id` of the request whose dialog failed.
- **PIN** — stored AES-256-GCM encrypted with `CREDENTIALS_KEY` (`db/credential-crypto.ts`), never
  returned by the API, never logged; a request body that is not valid JSON is rejected without
  logging it (`server.ts`), since it can carry a PIN. `local` mode uses a key the launcher keeps
  in `<dataDir>/credentials.key`. A connection without a stored PIN asks for it on each manual
  run.
- **Bank directory** — `banks/bundesbank-banks.json` is generated from the Bundesbank BLZ file by
  `scripts/generate-bank-directory.mts` (head offices only); `banks/known-servers.ts` holds the
  hand-maintained FinTS URLs. `banks/bank-directory.ts` serves `GET /api/banks`.
- **Single-process limits** — open TAN challenges, running setups and the sync messages live in memory
  of one process; a restart loses them.

## View frame

Every page has the same frame:

- **`<app-view-toolbar titleKey>`** (`shared/components/view-toolbar/`): one row with the page's title
  and its controls; those in an element marked `viewToolbarEnd` go to the trailing end. The controls'
  look is the global `.toolbar-control` (`styles/_view.scss`).
- **`.view-body`** (same file): the area below, which scrolls and is the `@container` pages size
  themselves against. `.view-body--docked` is for docked views, whose
  panels scroll themselves.
- **`<app-period-picker>`** (`shared/components/period-picker/`): the shared period of the
  `FilterStore`, on every page but the settings. The arrows step by the chosen unit; the panel offers the presets with
  their dates, all dates, free dates (either end may stay open) and the step unit. A range that is
  exactly a month, quarter or year is called by its name.
- **`<app-status-footer>`** (`features/status-footer/`, placed by `AppComponent`): number of
  transactions, income and expenses (without categories skipped in reports), and the bank
  connection that needs the user most (`bankStatus()`): it links to the Bank connections page, whose
  Sync panel shows what is needed. Here and on the accounts page a connection counts as up to
  date only while its last sync is recent enough (`isOutdated()`): one sync interval plus an hour, or a
  day without automatic sync. The footer counts the
  shared period's transactions unless the open page narrows them down further (`ShownTransactions`,
  used by the transactions page). Column filters of a table are not counted. It asks for the bank
  connections whenever a page opens, because automatic syncs run on the server. Demo data shows its
  badge instead. Hidden below 768 px.

## Docked views

`shared/docking/` lets a view arrange panels around a fixed main panel: dock, tab, split, float,
maximise, hide a side. It wraps `dockview-angular` ([ADR 0005](adr/0005-dockable-desktop-layout-with-dockview.md));
no code outside this folder touches dockview. All pages but the settings use it.

- **A view describes itself** with a `DockingLayout` (storage key, main panel, side panels with id,
  title key, component, side and size), passes it to `provideDocking(layout)` in its `providers`, and
  puts `<app-panels-menu>` into its toolbar and `<app-docking-host>` into its body. Panels and toolbar
  share the view's `DockingController`, e.g. `showPanel('details')`. Panels exchange data through the
  shared stores, never with each other.
- **The corners** belong to the left and right sides, which take the full height; with
  `fullWidthBottom` the bottom takes the full width instead (bank connections).
- **The main panel** cannot be closed, moved or covered by a drop. Only the free packages of dockview
  are used, so operation without a mouse is Malva's own: a menu on every panel, and splitters that take
  the arrow keys.
- **Saved layouts** (`LayoutPersistenceService`) live in the browser's `localStorage` under
  `malva.layout.<view>`: panel ids and sizes, never account or transaction data. Nothing is saved while
  a side is hidden or a panel maximised. A saved layout that does not fit the view any more (such as an Accounts layout that still holds the connection panel) is dropped
  for the default. Panel ids are therefore stable; renaming one discards the layouts that contain it.
  A layout is reset in the view's Panels menu or on Settings → Layouts. That tab takes the views from
  `DOCKED_VIEWS` (`docked-views.ts`), so that it does not load their panels; a layout's storage key must
  be one of its keys, which the compiler checks.
- **Below 1024 px** (host narrower than 940 px) there is no docking: the main panel is shown, and the
  Panels menu opens one side panel over it. The same happens when dockview's stylesheet cannot be loaded.
- **Bundle.** The library is only part of the chunks of docked views. `dockview.css` is its own file
  (`"inject": false` in `angular.json`), linked by `DockingStylesheet` when the first docked view opens.
  The look is in `styles/_docking.scss`, which maps every `--dv-*` variable to a design token.

## Multi-user

Several people can use one deployment. The only identity is the username the authenticating proxy
asserts (`AUTH_HEADER_USER`); nothing from the IdP is duplicated. Each user has a role stored in the
app database, and a signed-in user without a role can only ask for access. The decision is recorded in
[ADR 0007](adr/0007-roles-and-shared-database.md).
This section is about `DATA_SOURCE=postgres`; `local` and `demo` serve exactly one user, `INITIAL_OWNER`,
who is owner and has no user management.

Access rules (`x` = allowed):

|                                                                                 | no role | viewer | editor | owner |
| ------------------------------------------------------------------------------- | ------- | ------ | ------ | ----- |
| Own status, About, request access                                               | x       | x      | x      | x     |
| See accounts, transactions, categories, tax sections, connections, runs; export |         | x      | x      | x     |
| Own date presets and table densities                                            |         | x      | x      | x     |
| Edit transactions, categories, account types, tax sections                      |         |        | x      | x     |
| "Sync now", read sync state, answer its TAN                                     |         |        | x      | x     |
| Add, change, delete connections; PIN; account links                             |         |        |        | x     |
| CAMT and Hibiscus import                                                        |         |        |        | x     |
| Database connection                                                             |         |        |        | x     |
| Grant, change, remove roles                                                     |         |        |        | x     |

- **Role check.** `middleware/access.ts` reads the user's role on every request (no cache, so a change
  applies at once). `requireRole(minimum)` answers `403` `access-required` without a role and
  `role-not-sufficient` below the minimum. `app.ts` mounts every router with its read and write role;
  `bank-connections.ts` sets one on every route. Routes are never matched by URL string, because
  Express ignores case and trailing slashes. `app.spec.ts` fails for a route without a declared role.
- **Order.** Authentication (`middleware/auth.ts`), role check, finance database
  (`middleware/finance-db.ts`), router. Nobody without a role opens the finance database.
- **One finance database.** The installation has one database for all users, with the same
  versioned swap, memoised migrations and `ALLOWED_DB_HOSTS` check as before, behind
  `db/finance-database.ts` (see Data sources). Its connection is the one row of `database_connection`.
- **Becoming owner.** `INITIAL_OWNER` (one username, exactly as the proxy asserts it) is the owner
  while no connection is stored. The first successful save writes the connection and that user's
  owner row in one transaction. From then on only `app_users` counts, so the variable has no effect;
  a typo is fixed by restarting before setup.
- **Requests and roles.** `POST /api/access-request` stores an open request (`role` `NULL`). An owner
  grants a role or declines the request; declining or removing deletes the row, and the person can
  ask again. Owners are not limited in number, but the last one cannot be removed or demoted: changing
  or removing an owner locks the owner rows (`SELECT … FOR UPDATE`, ordered by username) in the same
  transaction, and the last one gets `409` `last-owner`.
- **Host allowlist.** The operator sets `ALLOWED_DB_HOSTS` (comma-separated `host` or
  `host:port`). It is checked when the connection is saved and tested, and again before the
  database is opened, so the owner cannot point the server at arbitrary hosts. An entry without a
  port allows every port of that host.
- **Database user.** The PostgreSQL role of the finance database needs only that database, with the
  right to create tables in its `public` schema (for the migrations). The app's own `DB_*` role
  needs its app database.
- **Server key.** `CREDENTIALS_KEY` (base64 of 32 random bytes) encrypts the database password and
  the bank PINs (AES-256-GCM, `db/credential-crypto.ts`); the app must open the finance database
  without any user's input, so nothing stronger is possible. Losing it means the password and every
  PIN are entered again. `local` needs the key too (the launcher creates it in its data folder);
  `demo` stores nothing and needs none.
- **Locks per installation.** Everything that must not run twice on the shared data is locked for the
  whole installation, not per user: the busy and reconfiguring state (`db/activity.ts`: a
  reconfiguration of the database is exclusive with operations that must not see the database switch
  underneath them; the conflict is `409` `busy`), the sync runs (`runKey` in `sync-service.ts`, see
  Bank sync) and the Hibiscus import (`importing` in `import-service.ts`). Each check and its mark
  happen in one synchronous turn. The add-connection wizard stays per user. **The state lives in
  process memory, so only a single backend process is supported.**

### Frontend

- `MeService` loads `/api/me` into a signal: `role`, `canEdit` (editor or owner), `isOwner`, and
  `isDemo` and `isLocal` from `dataSource`.
- **Guards.** `core/guards/access.guard.ts` sends a user without a role to the access page. The
  setup route and the owner-only settings tabs need the owner role. `core/utils/access.ts`
  (`landingOf`) picks the first page the role may open. `core/interceptors/access.interceptor.ts`
  sends `access-required` to the access page and reloads `/api/me` on `role-not-sufficient`.
  The database-not-configured redirect to setup is unchanged, but only owners reach setup.
- **Access page** (`features/access`, `/:locale/access`): "Request access", then "Requested, waiting for
  an owner". It also covers a user in `local` or `demo` who cannot be given access.
- **Setup** (`features/setup`, owners only): the database step — host from the allowlist, port (5432),
  name, user, password, "Test connection". The test says whether the database is empty (Malva creates
  its tables when saved), already a Malva database (used as it is) or holds other tables (saving
  is disabled).
- **Settings → Users** (`features/settings`, owners only): open requests first (grant a role or
  decline), then the users with a role picker and a remove action, in `<app-data-table>`.
- **Settings → Database** shows the same form (an empty password keeps the stored one); in
  `local` mode a read-only note, in `demo` mode the demo notice. Owners only.
- **Read-only states.** Viewers see read-only panels: category form and create, transaction panel,
  category assignment and selection bar, account type, tax sections. "Sync now" needs `canEdit`; adding
  a connection, the connection form, the PIN and the links need `isOwner`. The backend is the actual
  protection; these checks only avoid dead ends.
- **About** (`features/about`, lazy): opened from the user menu. The route `/:locale/about` has only
  `supportedLocaleGuard`, so it works before the database is set up. Its children are `project`
  (the default: author, focus, origin) and `release-notes` (newest first, from
  `packages/frontend/src/release-notes/{en,de}.json`, bundled with the app). The version, source and
  license links stay on top. The version shows as `0.1.0` (release, with its date), `0.1.0.f6c2999`
  (another commit), `0.1.0.f6c2999+uncommitted` (local changes) or `0.1.0+unknown` (commit not known).

## Authentication

This app never implements its own login, password storage, or session/JWT minting. It
**consumes** identity asserted by an upstream forward-auth proxy (Authentik, Keycloak behind
`oauth2-proxy`, Traefik forward-auth — the contract is generic and works with any of them).

The guarantee — **not accessible without the identity provider, even under misconfiguration** —
comes from two independent, always-on layers:

1. **Network isolation.** No Compose file in this repo ever publishes the app container's port.
   Only the fronting proxy service publishes a port; the app sits on an internal Docker network
   reachable only from that proxy.
2. **Shared secret, checked unconditionally.** The backend requires two things on every request,
   with no environment flag or mode that skips the check:
   - a configurable identity header (env `AUTH_HEADER_USER`, e.g. `X-Forwarded-User`)
   - a matching value in a second header carrying a pre-shared secret (env
     `INTERNAL_PROXY_SECRET`, compared in constant time)

   Missing or mismatched → `401`. A signed-in user without a role gets `403` on every route except
   `/api/me`, `/api/about` and `/api/access-request` (see [Multi-user](#multi-user)).

There is deliberately no `APP_ENV`-gated bypass anywhere near this check — an earlier draft of
this design trusted a plain dev-mode header with no secret, which would have been silently
exploitable if that mode's port were ever exposed by mistake. The fix was to delete that branch,
not harden it: the same check runs unconditionally in every environment.

Local, non-Docker development (`pnpm start:local`) gets its convenience from _outside_ the app:
`scripts/start-local.sh` generates a random `INTERNAL_PROXY_SECRET` into a gitignored
`.env.dev.local` on first run, and the Angular dev server's `proxy.config.mjs` injects that
secret plus a fixed identity header on every proxied request — exactly mimicking what a real
proxy sends. The backend cannot tell dev and production apart.

`docker-compose.example.yml` is the deployment example: Caddy asks `oauth2-proxy` whether the browser is
signed in, passes the email on as `X-Forwarded-User` and adds the secret (`docker/auth/Caddyfile`). The
identity provider is any OpenID Connect issuer; the profile `demo-idp` adds Dex as a stand-in. The
network `proxy` holds Caddy, `oauth2-proxy`, Dex and the app; the database and the logs are only on
`internal`, where the proxy cannot reach them.

This has been run end to end with a real login: Malva answers `401` to a request without the secret, and
a user name sent by the browser is ignored. Lessons from building such a setup (first with Keycloak,
which an earlier demo in this repo used):

- A bare top-level `header` directive sets _response_ headers, not the upstream request header —
  it was leaking the shared secret back to the client. Fixed with `header_up` inside
  `reverse_proxy`.
- Caddy reorders directives by a fixed precedence list regardless of file order, so
  `forward_auth` ran before the path-matched `reverse_proxy /oauth2/*`, gating oauth2-proxy's
  own sign-in page behind itself in an infinite redirect loop. Fixed by wrapping the three
  directives in an explicit `route { }` block, which runs them in the order written.
- The browser and `oauth2-proxy` must reach the identity provider under the same address, because
  `oauth2-proxy` checks the issuer. A container-only name such as `keycloak:8080` is unreachable by a
  browser. The example gives Dex the network alias `auth.localhost`, which browsers resolve to this
  machine. For Keycloak in the same Compose network, set `KC_HOSTNAME` to its public address.

The local launcher (`packages/launcher`) is such a proxy on one machine. It starts the backend on
a random free port and listens on 127.0.0.1 only. It sets the identity header to `local@localhost`
and the secret, overwriting any client values. A fresh random `INTERNAL_PROXY_SECRET` is made for
every launch. It answers `403` when the `Host` is not `127.0.0.1` or `localhost` with its port, or
when the `Origin` is foreign, and strips `Access-Control-Allow-*` from responses. The backend is
unchanged and has no bypass.

TLS termination is the proxy's responsibility; this app only ever speaks plain HTTP behind it.

## Logging and trace ids

Rules: the `logging`, `pino` and `logging-project` skills. The backend (`src/logging/`) writes one JSON
object per line to stdout through one pino logger, created in `server.ts` from the required
`LOG_LEVEL` and read with `getLogger()`. Modules never use `console`.

- **Trace id.** The frontend's `traceInterceptor` sends a W3C `traceparent` header
  (`00-<trace id>-<span id>-01`) with every API request. The first backend middleware takes its trace
  id, or creates one when the header is missing or invalid, and returns it in the `traceparent`
  response header, also for `401`, `404` and `500`. An `AsyncLocalStorage` carries the id, so every
  log line of the request has it as `traceId`.
- **One line per request.** An API request is logged when it ends: method, path without the query
  string, status and duration; `5xx` as `error` with the exception, everything else as `info`.
  Static files are logged only when they fail. The top-level error handler hands the exception to
  this line instead of logging it a second time.
- **No banking data.** Bodies, headers, query strings and user names are never logged. Exceptions go
  through an allowlist (`error-serializer.ts`): database errors lose `detail`, parameters and SQL,
  and messages that can quote data are replaced by a fixed text.
- **In the UI.** `<app-trace-id>` shows the id of the failed response under the error text
  (`RequestFailure` keeps it together with the error). The frontend's `LoggerService` logs each failed
  request once to the browser console, without its body or query.
- **Every failure has a message.** A view shows its own. What no view handles (a page that cannot be
  opened, an uncaught error) goes through `FailureNoticeService` to a notice above everything, also
  above open dialogs. `index.html` holds a static text for the case that the app cannot start at all.
- **Unreadable requests.** A body or path Express cannot read is answered with its 4xx (`400`, `413`,
  `415`) and logged at `info`. Bodies are read only after the authentication check.
- **Collector (optional).** `docker-compose.example.yml` holds Fluent Bit and VictoriaLogs under
  the Compose profile `logs`. Fluent Bit tails Docker's log files (read-only, no Docker socket) and keeps
  only containers whose log tag starts with the Compose project name. Only the app has that tag:
  PostgreSQL quotes row values in its messages. VictoriaLogs publishes no port;
  `scripts/find-trace.sh` queries it from inside its network. The app never depends on either.

## App shell and overview

- **Shell** (`core/components/shell/`) wraps every page: the sync banner and the routed page sit in
  its content column. Its mode follows the shell's own measured width (ResizeObserver, no media
  queries): from 768 px a rail of labelled icons (settings, dark-mode toggle and user menu at its
  end), and below that a top bar whose menu button opens the navigation as a CDK overlay drawer (focus
  trap; Escape, backdrop and navigation close it and return focus to the button). The shell is
  viewport-high; each page scrolls its own `.view-body`.
  Navigation: Overview, Banks, Accounts, Transactions, Categories, Settings.
- **Overview** (`features/overview/`, route `/:locale/overview`) is the landing page (the empty
  path and the fallback redirect there), a docked view (`OVERVIEW_LAYOUT`) about all accounts, whatever
  is filtered on the transactions page. Its main panel (`CockpitComponent`) shows the total balance per
  currency (accounts without a balance are left out and counted), income and expenses of the shared period
  and its top five expense categories (by `booking_date`; category assignment via
  `assignCategories()`; categories skipped in reports are left out, uncategorised transactions count),
  computed client-side by the pure helpers in `overview-aggregations.ts`. Around it: the accounts with
  their balances, each leading to its details, the 50 most recent transactions of the period, each opening
  in the transactions page, and the history.
- **Themes and fonts.** Six identities; `malva` is the fallback when nothing is stored (see
  `theme-resolution.ts` and its copy in `index.html`). Fonts are self-hosted from `@fontsource`
  packages (latin and latin-ext subsets, weights 400–700) imported in `styles.scss`; the app makes
  no request to a font CDN.

## Internationalization

The frontend ships two locales, `en` and `de`. There is no backend involvement: the API sends no
localized text, and database content (account, category and payee names, transaction purposes) is
user data and is shown as-is.

- **URL is the source of truth.** Every route is `/:locale/...`; `LocaleService` mirrors the first
  URL segment into a `locale` signal and sets `<html lang>`. Bare or unsupported-locale URLs
  redirect to `/{preferred}/overview`, where preferred is `de` if `navigator.language` starts with
  `de`, else `en`. The locale is not persisted separately, so the URL alone decides it.
- **Dictionaries** live in `packages/frontend/src/i18n/{en,de}.json` and are bundled (imported as
  JSON, not fetched). `en.json` defines the `TranslationKey` type and `de.json` must satisfy
  `Record<TranslationKey, string>`, so a key missing in either file is a compile error. A spec also
  checks that placeholders match across locales.
- **`TranslationService.t(key, params?)`** resolves `{name}` placeholders and throws on a missing
  param. It reads the locale signal, so template calls update on language switch.
- **Number formatting** passes the locale explicitly to `DecimalPipe` (`LOCALE_ID` is fixed at
  bootstrap and cannot follow a URL change); German locale data is registered in `app.config.ts`.
  Dates stay ISO (`yyyy-MM-dd`).
- **Language switcher** is a group of the user menu, next to the themes. It swaps the
  locale segment and keeps path, query params and fragment.

Adding a locale: add it to `SUPPORTED_LOCALES` (`core/models/locale.model.ts`), create its
dictionary, register it in `DICTIONARIES` (`core/models/translation.model.ts`), register its Angular
locale data in `app.config.ts`, and add a `locale.<code>` label to every dictionary.

## Settings

Settings are accessed via a route-based tab interface at `/:locale/settings/<tab>`,
with all tabs defined in a single source (`SETTINGS_TABS` in `settings-tabs.ts`). The route
structure is: root shell component loads the active tab child route lazily. The first tab is
the default. Settings are reachable from the shell's navigation and the user menu. Currently implemented: five tabs. **Database** sets the finance database's connection (owners
only, see Multi-user), **Users** grants and removes roles (owners only), **Import** imports a Hibiscus
database (owners only, see Hibiscus import). **Date range presets** shows a preset picker on the left; picking one saves it immediately. **Layouts** lists
the docked views, says which of them this browser has a saved arrangement for, and resets each one
(see [Docked views](#docked-views)). (The former
Table density tab and its demo table were removed; density is chosen in each page's toolbar.)

## Local development

See the root `README.md` for the full setup. In short: `pnpm start:local`
(`scripts/start-local.sh`) starts the local PostgreSQL container (`docker-compose.dev.yml`; app
database `malva_app`, finance database `malva`, created by `docker/postgres-init/`) and both packages
together, with the auth contract satisfied automatically (see above) — no manual token setup
needed. An `.env.dev.local` from the MariaDB days is migrated once (backup first): its MariaDB
values move to `HIBISCUS_DB_*`, and the old Hibiscus MariaDB then starts too, under the compose
profile `hibiscus`, on its existing volume.

## Release packaging

`scripts/package-release.sh <version>` needs `NODE_VERSION`; `TARGETS` optionally limits the
targets (`linux-x64 linux-arm64 darwin-x64 darwin-arm64 win-x64`). For each target it builds
`release/malva-<version>-<target>.tar.gz` (`.zip` for Windows). It holds the official
Node runtime (sha256-verified), `app/` (backend dist and production `node_modules`, the frontend
as `public/`, `demo-data/`, the launcher dist), `start.sh` / `start.cmd` and `README.txt`.
The start scripts run the launcher, which asks for demo data or the local database
(`DATA_SOURCE=local`, a PGlite folder, by default `~/.malva/data`; flags `--demo`, `--local`,
`--data-dir`). PGlite is WebAssembly, so every target uses the same `node_modules`.

`.github/workflows/ci.yml` runs on every push to `main` and every pull request: format check,
lint, typecheck and tests (with the build they depend on), the same as the pre-push hook. On a
push to `main` it then calls `.github/workflows/image.yml` to build the image with the FinTS
product ID and push it as `edge` and `sha-<commit>`; pull requests build no image.

Versions: `packages/backend/package.json` is the only version source. The release commit bumps it
(`claude --agent create-tag` does this locally; CI never creates tags). The other packages stay at
`0.0.0`. Tags are `x.y.z` without `v`.

`.github/workflows/release.yml` runs on a semver tag push. Its `checks` job first runs
`scripts/release-notes.mjs <version>`, which fails unless the tag, the backend version and the newest
entry of both notes files agree, and it checks that the tagged commit is on `main`. Then it runs lint,
typecheck and test, the image (`linux/amd64`, `linux/arm64`, via `image.yml`) pushed to
`ghcr.io/lkleen/malva` as `<version>`, `<major>.<minor>` and `latest`, and package, then
`gh release create --notes-file` with the English entry and all archives. `workflow_dispatch` is a
dry run that uploads workflow artifacts and builds the image without pushing. `NODE_VERSION` is pinned
in the workflow. `latest` is the newest release; `edge` follows `main`. See
[ADR 0006](adr/0006-version-source-tag-flow-and-image-tags.md).

Build info: a built backend carries `dist/build-info.json` (`state` `release`, `commit` or
`uncommitted`, and `commit`), written by `dist/about/write-build-info.js`. The image gets the commit
and state as build args `BUILD_COMMIT` and `BUILD_STATE`, because `.git` is not in its build context.
`scripts/package-release.sh` asks git instead; it sets the release state only when `RELEASE_BUILD=true`,
which only `release.yml` on a tag sets. Without the file (`pnpm start:local`), the backend asks git on
each `GET /api/about`; without git the commit is unknown.

Only official builds (pushes to `main`, version tags) embed the FinTS product ID: the workflow
writes the repository secret
`FINTS_PRODUCT_ID` to a runner-only file, `package-release.sh` embeds it via
`FINTS_PRODUCT_ID_FILE` into the staged `app/dist` (never `packages/backend/dist`), and the
Dockerfile gets it as the BuildKit secret `fints_product_id` for its embedding step only. The
image build runs with `no-cache`, and a check after the push fails the run if the image lacks
the embedded file.
