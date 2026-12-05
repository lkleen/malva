# Own PostgreSQL database, Hibiscus as importer (roadmap steps 3 and 4)

- **Status:** done
- **Plan of record:** this file
- **Branches:** PR A `own-database` off `redesign`; PR B `hibiscus-import` off `own-database`
  (both re-targeted to `main` once lkleen/malva#2 is merged)

## Context

Malva has been a frontend for a Hibiscus MariaDB database: it reads and writes the Hibiscus tables
(`konto`, `umsatz`, `umsatztyp`) one-to-one, adds `hf_*` tables next to them, and its bank sync
imitates Hibiscus (MT940, Hibiscus checksums, `protokoll` rows). From now on Malva goes its own way:

- its own **PostgreSQL** schema with **English column names** and only the columns the app uses;
- Hibiscus is only an **import source** (MariaDB now; H2 through Jameica's export format later);
- the FinTS sync is **removed for now** and is rebuilt later on CAMT.

Decided with the user (2026-12-05):

| Topic        | Decision                                                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------------------------ |
| Bank sync    | Remove the sync, bank connections and the user key (it only encrypts PINs) entirely; git history keeps them        |
| Multi-user   | Unchanged: one Postgres database per user, configured in setup; the app database keeps the users                   |
| "Creation"   | Malva creates its tables in an **empty** existing database; it never runs `CREATE DATABASE`                        |
| Launcher     | Embedded **PGlite** database in a local folder; no server to install                                               |
| Purpose text | `zweck`, `zweck2`, `zweck3` become one `purpose`, joined with `''` (exactly as category matching joins them today) |
| H2 import    | Postponed: later it imports Jameica's own export format; not part of this plan                                     |
| Delivery     | Two stacked PRs: A = own schema (step 3), B = Hibiscus MariaDB import (step 4)                                     |

## Design

### Data sources (`DATA_SOURCE`, required)

| Value      | App database (users) | User database                                                   | Server key needed |
| ---------- | -------------------- | --------------------------------------------------------------- | ----------------- |
| `postgres` | Postgres from `DB_*` | per user, entered in setup; host must be in `ALLOWED_DB_HOSTS`  | yes               |
| `local`    | none                 | one PGlite folder (`LOCAL_DB_DIR`); exactly one `ALLOWED_USERS` | no                |
| `demo`     | none                 | in-memory PGlite, seeded from `demo-data.json.gz` at startup    | no                |

- One `Db` interface (`packages/backend/src/db/database.ts`): `query`, `queryArrays` (columnar
  transactions payload, `rowMode: 'array'`), `transaction(fn)`. Two implementations: `PgDb` (`pg`
  pool) and `PgliteDb` (`@electric-sql/pglite`). Type parsers on both: `numeric` → JS number,
  `date` → `'YYYY-MM-DD'` string, `timestamptz` → ISO string. `AsyncLocalStorage` stays: `getDb()`
  replaces `getPool()`.
- **Demo runs on PGlite too**, so `DemoStore` and every `Demo*Repository` (MariaDB emulation) are
  deleted: there is one repository implementation, and its specs run against a real in-memory
  PGlite instead of SQL-text mocks.
- `BANK_CREDENTIALS_KEY` is renamed `CREDENTIALS_KEY` (it now only encrypts users' database
  passwords; `CredentialCrypto` stays). `start-local.sh` renames it in existing env files.
- Dependencies: add `pg` (MIT), `@electric-sql/pglite` (Apache-2.0 / PostgreSQL licence); remove
  `lib-fints` and `mysql2` in PR A (PR B adds `mysql2` back, for the importer only). All
  AGPL-compatible.

### Migrations

- Migrations are TypeScript modules exporting SQL strings (`db/migrations/user/0001-initial.ts`,
  `db/migrations/app/0001-initial.ts`) — not `.sql` files, which `.gitignore` excludes and `tsc`
  does not copy. A runner applies them in order and records them in `schema_migrations
(version int primary key, applied_at timestamptz)`, inside one transaction per migration.
- App migrations run at startup (`postgres` mode); user migrations run once per database on first
  use (replacing the `ensure*Table` functions), memoised like today.
- A database whose `schema_migrations` reports a newer version than the app knows is refused.

### Schema v1 (user database)

| Table               | Columns                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accounts`          | `id`, `holder_name`, `label`, `account_number`, `iban`, `bic`, `currency`, `balance`, `category`                                                                                                                                                                                                                                                                                          |
| `transactions`      | `id`, `account_id` → accounts, `booking_date`, `value_date`, `amount`, `balance`, `counterparty_name`, `counterparty_name2`, `counterparty_account`, `counterparty_bank_code`, `purpose`, `booking_text`, `transaction_code`, `end_to_end_id`, `purpose_code`, `customer_reference`, `mandate_id`, `creditor_id`, `comment`, `category_id` → categories (`ON DELETE SET NULL`), `pending` |
| `categories`        | `id`, `name`, `parent_id` → categories, `number`, `pattern`, `is_regex`, `kind` (`'expense' \| 'income' \| NULL` = any), `color` (`'#rrggbb'` or `NULL` = no own colour), `comment`, `account_id` → accounts, `account_category`, `skip_in_reports`                                                                                                                                       |
| `tax_sections`      | `code`, `name`, `form`, `belongs`, `excludes`, `receipts`, `note` (defaults and `St-0` seeded by the migration)                                                                                                                                                                                                                                                                           |
| `category_tax_tags` | `category_id` → categories (cascade), `code` → tax_sections (`ON UPDATE CASCADE ON DELETE RESTRICT`), `updated_at`                                                                                                                                                                                                                                                                        |
| `settings`          | `key` primary key, `value jsonb`, `updated_at` (no user column: one user per database)                                                                                                                                                                                                                                                                                                    |

- Ids are `integer generated by default as identity` (the importer can keep source ids and then
  moves the sequences on). Amounts and balances `numeric(15,2)`, dates `date`, booleans `boolean`,
  text `text` (length limits stay in the zod schemas).
- Dropped because nothing uses them: `unterkonto`, `blz`, `saldo_datum`, `saldo_available`,
  `checksum`, `primanota`, `addkey`, `txid`, the raw `flags` bitfields and `customcolor` (folded into
  `pending`, `skip_in_reports` and a nullable `color`).
- App database: `app_users` (`username`, `db_host`, `db_port`, `db_name`, `db_user`, encrypted
  password columns, `db_version`, `updated_at`, unique (`lower(db_host)`, `db_port`, `db_name`));
  the `key_*` columns go with the user key.
- Concurrency guards stay (`expected`/`next`, `409`): `<=>` becomes `IS NOT DISTINCT FROM`;
  Postgres errors `23505` / `23503` map to the existing domain errors in `repository-errors.ts`.

### API and contracts

- Contracts keep mirroring the columns one-to-one in snake_case, now English: `AccountRow`,
  `TransactionRow`, `CategoryRow`, `TransactionEditableFields` (`comment`, `category_id`),
  `TransactionAssignRequest.category_id`, `TaxTag`. The transactions payload stays columnar.
- `Me`: drop `key`; `dataSource: 'postgres' | 'local' | 'demo'`.
- `UserDatabaseTestResponse`: `hibiscusSchema` becomes `schema: 'empty' | 'malva' | 'other'`;
  saving a database answers `400` `database-not-empty` for `other`, `409` `schema-too-new` for a
  newer Malva schema. In `local`/`demo` mode test and save answer `409` (`local-mode` / `demo-mode`).
- Deleted: `sync.d.ts`, the key types, `/api/user/key*`, `/api/bank-connections*`, `/api/sync/*`.

### Setup

- **Database step** (`postgres`): the existing form; the test reports _empty → Malva creates its
  tables_, _Malva database → it is used_, or _other tables → refused_. In `local` mode the step
  shows the local folder read-only; in `demo` setup is skipped as today.
- **Import step** (PR B): optional, _Import from Hibiscus (MariaDB)_ or _Start empty_. When the
  database already holds accounts, transactions or categories the import is disabled with a
  "not available for a database that already holds data" note (lifting that comes later). The H2
  option is shown as "coming later".
- The setup guard checks `database` only; the key steps, mode picker and key reveal are deleted.

### Hibiscus import (PR B)

- `POST /api/import/hibiscus/test`: connect to a Hibiscus MariaDB (host must be in
  `ALLOWED_DB_HOSTS`), report row counts of `konto`, `umsatz`, `umsatztyp` and whether the old
  `hf_tax_section`, `hf_category_tax_tag`, `hf_user_setting` tables exist.
- `POST /api/import/hibiscus`: `409` `not-empty` unless the target is empty; otherwise one
  transaction on the user database, batched inserts, source ids kept, sequences moved on; the
  user is marked busy (`db/user-activity.ts` stays) so the database cannot be switched meanwhile.
  Answers the imported counts.
- Mapping (pure functions, unit-tested): the column table above; `purpose = zweck ‖ zweck2 ‖ zweck3`
  (nulls skipped, `''` separator); `pending = flags & 2`; `kind` from `umsatztyp` 0/1/else;
  `color` = `#rrggbb` from `"r,g,b"` or `#rrggbb` when `customcolor = 1`, else `NULL`;
  `skip_in_reports = flags & 1`; `is_regex = isregex = 1`. Tax sections, tax tags and the current
  user's `hf_user_setting` rows are imported when present (sections replace the seeded defaults).
- The mysql2 connection is read-only by statement (only `SELECT`), closed after the run; the
  password is never stored or logged.

### Removed (PR A)

Backend `sync/**` (incl. the GPL-2.0 ports `hibiscus-checksum.ts`, `umsatz-merge.ts`),
`repositories/{bank-connection,sync-run}.ts`, `routes/{bank-connections,sync,user-key}.ts`,
`sync/user-keys.ts`, `scripts/verify-hibiscus-checksums.ts`, demo bank/sync repos; frontend
`features/{sync,bank-connections,key}/**`, `settings/encryption-key/**`, setup `key-*` components,
the sync banner, the accounts page's sync section, and their i18n keys (≈180 per locale).

### Infra

- `docker-compose.dev.yml`: `db` = `postgres:17` on `127.0.0.1:5432`, volume `malva_db_dev_volume`,
  an init script (`docker/postgres-init/create-user-db.sh`) that also creates the user database
  `malva`; `hibiscus-db` (MariaDB, the existing volume `hibiscus_db_dev_volume` as
  `external: true`) under the compose profile `hibiscus`, so the old local data stays importable.
- `start-local.sh` migrates an existing `.env.dev.local` once: `DB_*` of the MariaDB become
  `HIBISCUS_DB_*`, new random Postgres `DB_*` are generated, `DATA_SOURCE=postgres`,
  `BANK_CREDENTIALS_KEY` → `CREDENTIALS_KEY`, `ALLOWED_DB_HOSTS=127.0.0.1`. It starts the
  `hibiscus` profile only when `HIBISCUS_DB_PASSWORD` is set.
- `docker-compose.auth-demo.yml`: `demo-db` becomes Postgres; app env `DATA_SOURCE=postgres`.
- Launcher: modes `demo` | `local` (`--local`, `--data-dir`, default `~/.malva/data`); the MariaDB
  prompt and `server-key.ts` go. `package-release.sh` README text updated. PGlite is pure WASM, so
  every release target keeps working.

## Phases

### Phase A1 — Remove sync and key (backend)

- **Status:** done
- **Started:** 2026-12-05 10:35
- **Ended:** 2026-12-05 10:52

Delete the files listed under _Removed_, unwire them from `server.ts`, `data-source.ts`,
`routes/me.ts`, `db/user-pools.ts`, demo store; drop `lib-fints`. Tests, lint, typecheck green.

### Phase A2 — Remove sync and key (frontend)

- **Status:** done
- **Started:** 2026-12-05 10:35
- **Ended:** 2026-12-05 10:52

Delete the frontend files listed under _Removed_; edit `app.component`, `accounts.component`,
`settings-tabs.ts`, `setup.component`, `database-configured.guard.ts`, `MeService`,
`api.service.ts`, both i18n files.

### Phase A3 — Contracts (main session)

- **Status:** done
- **Started:** 2026-12-05 10:52
- **Ended:** 2026-12-05 10:58

Rewrite `packages/shared/src/contracts/{accounts,transactions,categories,tax-tags,user}.d.ts` to
the design above; delete `sync.d.ts`.

### Phase A4 — Database layer, migrations, config

- **Status:** done
- **Started:** 2026-12-05 11:00
- **Ended:** 2026-12-05 12:25

`db/database.ts` (`Db`, `PgDb`, `PgliteDb`, parsers, `getDb`, context), migration runner and both
v1 migrations, `config/config.ts` (three data sources, `CREDENTIALS_KEY`, `LOCAL_DB_DIR`),
`data-source.ts`, `UserDatabases` for `postgres`/`local`/`demo`, `testDatabaseConnection` with the
`schema` state, `routes/user-database.ts`, `routes/me.ts`, `middleware/user-db.ts`. Specs against
in-memory PGlite.

### Phase A5 — Repositories

- **Status:** done
- **Started:** 2026-12-05 11:00
- **Ended:** 2026-12-05 12:25

Rewrite every repository on `Db` with the new tables (`accounts`, `transactions`, `categories`,
`tax-section`, `tax-tag`, `user-setting` → `settings`, `app-user`), keep the interfaces' semantics
(guards, all-or-nothing assign, cycle check, FK → domain errors), `categories/category-update.ts`
and `transactions/transaction-update.ts` limits. Repository specs run on in-memory PGlite with the
migrations applied.

### Phase A6 — Demo on PGlite

- **Status:** done
- **Started:** 2026-12-05 12:05
- **Ended:** 2026-12-05 12:25

Generator emits the new row shapes (one `purpose`, `pending`, `kind`, hex `color`,
`skip_in_reports`); `demo-dataset.ts` seeds an in-memory PGlite (batched inserts, sequences moved
on, date presets per user); delete `demo-store.ts` and the `Demo*Repository` files and specs.

### Phase A7 — Frontend on the new contracts

- **Status:** done
- **Started:** 2026-12-05 11:00
- **Ended:** 2026-12-05 12:05

Rename every field use (transactions store columns, `category-matching.ts` with `purpose` as the
one `zweck` field, `category-report*`, overview, export, row details, edit/assign dialogs,
`category-draft.ts`, categories page and dialog, account filter/label, tax). One Purpose column;
`colFlags` → Pending (yes/no); categories: one colour column, Skip-in-reports column instead of
flags, `kind` translated; `category-color.ts` reduced to hex. Update i18n keys (en + de) and specs.

### Phase A8 — Setup and database settings

- **Status:** done
- **Started:** 2026-12-05 12:05
- **Ended:** 2026-12-05 12:25

`database-form` with the `schema` result texts, local-mode read-only view, `user-errors.ts`, setup
flow with only the database step; Hibiscus wording in UI texts replaced.

### Phase A9 — Infra and launcher

- **Status:** done
- **Started:** 2026-12-05 11:00
- **Ended:** 2026-12-05 12:05

Compose files, init script, `start-local.sh` env migration, `.env.example`, launcher `local` mode,
`package-release.sh` text, Dockerfile check.

### Phase A10 — Docs and verification (main session)

- **Status:** done
- **Started:** 2026-12-05 12:25
- **Ended:** 2026-12-05 11:50

`docs/architecture.md` (data sources, data model, API, multi-user, bank sync section → "removed,
CAMT later", local dev, release), `README.md`, `CLAUDE.md` (intro line, data-source wording), the
project skill `.claude/skills/transactions-table` (new names, one purpose column; it is not a
claude-config copy). Quality gates and the checks below. Open PR A.

### Phase B1 — Importer backend

- **Status:** done
- **Started:** 2026-12-05 12:10
- **Ended:** 2026-12-05 12:45

`mysql2` back as dependency; `import/hibiscus-reader.ts` (SELECT-only), `import/hibiscus-mapping.ts`
(pure, spec'd per rule above), `import/import-service.ts` (empty check, one transaction, batches,
sequences, busy mark), `routes/import.ts`, `packages/shared/src/contracts/import.d.ts`. Specs: mapping
units; service end-to-end into in-memory PGlite with a faked reader.

### Phase B2 — Importer frontend

- **Status:** done
- **Started:** 2026-12-05 12:10
- **Ended:** 2026-12-05 12:45

Setup import step (MariaDB form reusing the database form's fields, test with counts, import,
skip; H2 "coming later"); Settings tab **Import** with the same component, disabled when not empty;
i18n en + de.

### Phase B3 — Docs and verification (main session)

- **Status:** done
- **Started:** 2026-12-05 12:45
- **Ended:** 2026-12-05 12:55

Architecture _Hibiscus import_ section, README (import from an existing Hibiscus MariaDB; the
`hibiscus` dev profile), checks below. Open PR B.

## Execution

| Step | Agent        | Model / effort  | Wave | Write set                                                                                                                                 | Reads                             |
| ---- | ------------ | --------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| A1   | implementer  | sonnet / medium | 1    | backend sync/key files, `server.ts`, `data-source.ts`, `routes/me.ts`, `db/user-pools.ts`, `demo/**`, backend `package.json`              | survey of sync dependencies       |
| A2   | implementer  | sonnet / medium | 1    | frontend files listed in A2, `i18n/*.json`                                                                                                | survey of frontend sync/key files |
| A3   | main session | —               | 2    | `packages/shared/src/contracts/**`                                                                                                        | this plan                         |
| A4   | implementer  | sonnet / high   | 3    | `db/**`, `config/**`, `data-source.ts`, `middleware/user-db.ts`, `routes/{me,user-database}.ts`, backend `package.json`, `pnpm-lock.yaml` | A3                                |
| A7   | implementer  | sonnet / high   | 3    | frontend `features/{transactions,overview,categories,accounts}/**`, `core/utils/**` (not `user-errors.ts`), `core/tax/**`, `i18n/*.json`  | A3                                |
| A9   | implementer  | sonnet / medium | 3    | compose files, `docker/**`, `scripts/**`, `.env.example`, `packages/launcher/**`, `Dockerfile`                                            | A3, config design                 |
| A5   | implementer  | sonnet / high   | 4    | `repositories/**`, `categories/**`, `transactions/**`, `tax/**`, `settings/**`                                                            | A4                                |
| A6   | implementer  | sonnet / medium | 4    | `demo/**`                                                                                                                                 | A4                                |
| A8   | implementer  | sonnet / medium | 4    | `features/setup/**`, `features/settings/database/**`, `core/utils/user-errors.ts`, `core/services/me.service.ts`, `i18n/*.json`           | A3, A7 done (shared i18n files)   |
| A10  | main session | —               | 5    | docs, `CLAUDE.md`, `README.md`, `.claude/skills/transactions-table/**`, this plan                                                         | everything                        |
| B1   | implementer  | sonnet / high   | 6    | `import/**`, `routes/import.ts`, `server.ts`, `contracts/import.d.ts`, backend `package.json`, `pnpm-lock.yaml`                           | PR A                              |
| B2   | implementer  | sonnet / medium | 7    | `features/import/**`, `features/setup/**`, `settings-tabs.ts`, `api.service.ts`, `i18n/*.json`                                            | B1 contract                       |
| B3   | main session | —               | 8    | docs, `README.md`, this plan                                                                                                              | everything                        |

**Execution change (2026-12-05):** A4 and A5 run as one agent in wave 3: replacing the pool breaks
every repository until they are rewritten, so a split would leave both agents on a backend that
does not compile. `repositories/app-user.ts` belongs to that agent too. It writes a minimal
`demo/demo-database.ts` (in-memory PGlite, migrated, not seeded) that A6 completes.

**Escalation (2026-12-05):** the sonnet agent for A4+A5 stopped twice with the work half done
(wiring, then specs), so the rest was split into narrower agents: repository specs on PGlite
(sonnet) and the remaining backend specs/lint (opus, one tier up).

Waves write disjoint files; `i18n/*.json` is written by A2 (wave 1), A7 (wave 3) and A8 (wave 4)
only. The main session reviews each wave's diff and runs the quality gates between waves.

## Execution notes

- Phase A6: the demo generator's second purpose line is a separate field (card terminal
  timestamp, foreign amount), so the demo joins the lines with a space; the `''` join applies to
  the Hibiscus import (B1), where the lines are fixed-width splits.
- Phase A4/A5: `/api/user/database/test` also answers `409` `schema-too-new` (not only the save);
  local and demo modes have no app database and use a `NoAppUserRepository`.
- Phase A10 verification found and fixed: the app database passed for a user database (both
  recorded migrations in `schema_migrations`; the app database now uses
  `app_schema_migrations`), the Postgres init script was not executable, the Docker build tried
  to build the launcher without its dependencies (now builds backend and frontend only), and
  templates the specs never render still used old field names (`ng build` caught them).
- Phase A10: CLAUDE.md gained the rule that schema changes are new migrations; the README's GPL
  note went with the two removed Hibiscus ports (no ported code is left).

- Phase B1/B2 (execution start): the import contract (`contracts/import.d.ts`) was written first
  by the main session so backend and frontend run in parallel. Import works in `local` mode too
  (any host: the server runs on the user's machine); demo answers `409 demo-mode`.
- Phase B3 verification: the developer's real Hibiscus database (6 accounts, 9,965 transactions,
  304 categories) was imported into the dev database; per-account counts and sums, pending and
  stored-category counts match, and every transaction's purpose (by hash), dates, amount and
  category match the source row for row; a second import answers `409 not-empty`. Not done: the
  by-category totals against the old app on `main` (the matching code was only renamed; its
  specs cover it).

## Verification

1. Quality gates after every wave: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`,
   `pnpm format:check` (the pre-push hook runs them too).
2. Repository and importer specs run against a real in-memory PGlite with the migrations applied
   (guards, `409`s, cascade/restrict, cycle check, all-or-nothing assign, column payload order).
3. `pnpm start:local` on the user's existing `.env.dev.local`: the env file is migrated, Postgres
   starts, setup connects to the empty `malva` database, the tables are created, the app opens on
   an empty overview; a second save reports _Malva database_. A database with foreign tables is
   refused.
4. Launcher: `node packages/launcher/dist/main.js --local --data-dir /tmp/malva-check` creates the
   PGlite folder and starts; `--demo` opens on demo data. Preview `malva-demo` in the browser pane:
   overview, transactions (one Purpose column, Pending column), by-category report, categories page
   and dialog, export — at 375, 768 and 1280 px, no console errors.
5. PR B: `docker compose --profile hibiscus` brings up the old Hibiscus MariaDB; import it in setup
   into the empty dev database; compare row counts of accounts/transactions/categories/tax tags with
   the source, spot-check a few transactions (purpose join, pending, category, colour), check the
   by-category report totals for one month against the previous app on `main`. A second import is
   refused with `not-empty`.
6. `docker-compose.auth-demo.yml` still starts and reaches setup through Caddy (no published app
   port).
