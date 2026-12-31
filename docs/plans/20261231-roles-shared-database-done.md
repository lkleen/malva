# One shared database with owner, editor and viewer

Status: done

## Context

Today every user brings their own PostgreSQL database, and `ALLOWED_USERS` decides who gets in. People
in one household therefore can't work on the same accounts, and adding someone needs an env change and
a restart.

New model: one finance database per installation, shared by all its users. Each user has a role stored
in Malva. The user named in a new env var sets Malva up and becomes owner. Others request access in
the UI, and an owner grants a role.

Decided with the user: several owners are possible, but never zero; editors may start a sync, nothing
more, on bank connections; no backward compatibility; the next release is a major one (`1.0.0`).

## Access rules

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

The proxy contract stays: identity header plus `INTERNAL_PROXY_SECRET` on every request, otherwise
`401`, no bypass. The role check replaces only the `ALLOWED_USERS` step. **Consequence:** everyone who
can sign in at the identity provider can reach the "request access" page, but no financial data.

## Design

### Storage (app database, `DB_*`)

The app database stays: Malva must know its users and the connection before it can open the finance
database. New app migration `0002` drops the old `app_users` and creates:

- `app_users(username PK, role NULL | 'owner' | 'editor' | 'viewer', requested_at, updated_at)`. A
  `NULL` role is an open request. Declining or removing deletes the row; the person may ask again.
- `database_connection`: a single row (`id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id)`) with the
  current connection columns and `version`.

New user migration `0005`: `settings` gets a `username` column and the key `(username, key)`. The
existing rows belong to nobody identifiable, so they are deleted.

**Effect on the existing installation:** accounts, transactions, categories, bank connections and PINs
stay in the finance database (keep the same `CREDENTIALS_KEY`). The connection has to be entered once
more in setup, and saved date presets and table densities return to the defaults.

### Becoming owner

- `INITIAL_OWNER` (required, one username exactly as the proxy asserts it) replaces `ALLOWED_USERS`.
- While no connection is stored, exactly that user counts as owner. The first successful save writes
  the connection and their owner row in one transaction. From then on only `app_users` counts and the
  variable has no effect, so a typo can be fixed before setup by restarting.
- Changing or removing an owner locks the owner rows (`SELECT … FOR UPDATE`, ordered by username) in
  the same transaction. Two owners removing each other at once can't leave zero; the last one gets
  `409 last-owner`.
- `local` and `demo`: `INITIAL_OWNER` is the fixed owner, anyone else gets `403`, and there is no user
  management. The launcher passes `local@localhost`.

### Backend

- `middleware/auth.ts`: drop the allowlist, keep the `401` checks unchanged.
- New `middleware/access.ts`: reads the role on every request (no cache, so a change applies at once)
  and provides `requireRole(minimum)`. Every router is mounted with explicit read and write roles in
  `app.ts`; `bank-connections.ts` sets one on every route. No matching on URL strings, because Express
  ignores case and trailing slashes and a string rule could be bypassed.
- Order: auth, role, finance database, router. Nobody without a role opens the finance database.
- `UserPools` becomes one pool for the installation (`db/finance-database.ts`), keeping its versioned
  swap, memoised migrations and `ALLOWED_DB_HOSTS` check. The local and demo variants follow.
- `UserContext.user` becomes nullable for scheduled work; `currentUser()` throws when it is `null`.
- **Locks move from per user to per installation**, otherwise two users could collide on the shared
  data: `db/user-activity.ts` (busy / reconfiguring), `runKey` in `sync-service.ts` (connection id
  only, so an editor can answer the TAN of a run someone else started), and `importing` in
  `import-service.ts`. The connection wizard stays per user.
- `scheduler.ts` loops over the connections of the one database, no longer over users. This also
  removes the gap where a removed user's sync kept running.
- `setting.ts`, the Hibiscus import and the demo seed write settings with the username.

### API

| Route                         | Role  | Notes                                                      |
| ----------------------------- | ----- | ---------------------------------------------------------- |
| `GET /api/me`                 | any   | adds `role` (or `null`) and `accessRequested`              |
| `POST /api/access-request`    | any   | idempotent, `204`                                          |
| `GET /api/users`              | owner | users and open requests                                    |
| `PUT /api/users/:username`    | owner | `{ role }`; `404 unknown-user`, `409 last-owner`           |
| `DELETE /api/users/:username` | owner | declines or removes; `409 last-owner`                      |
| `/api/database` (+ `/test`)   | owner | replaces `/api/user/database`; `database-in-use` goes away |

`403` bodies: `access-required` (no role) and `role-not-sufficient`. Types live once in
`packages/shared/src/contracts/user.d.ts`.

### Frontend

- `MeService`: `role`, `canEdit`, `isOwner`.
- New page `/:locale/access` for users without a role: "Request access", then "Requested, waiting for
  an owner". It also covers a user in `local`/`demo` who can't be given access.
- Guards: no role goes to `access`; setup is for owners only. If the database isn't usable, editors and
  viewers see that an owner has to fix it. The existing interceptor also handles `access-required`, and
  reloads `/api/me` on `role-not-sufficient`.
- New owner tab Settings → Users: open requests first (grant a role or decline), then the users with a
  role picker and remove, using `<app-data-table>`. The Database and Import tabs become owner only,
  through a `minRole` on `SETTINGS_TABS` that also guards the routes.
- Viewers get read-only panels: category form and create, transaction panel, category assignment and
  selection bar, account type, tax sections. "Sync now" needs `canEdit`; add connection, connection
  form, PIN and links need `isOwner`. The backend is the actual protection; this only avoids dead ends.
- All new texts and error codes in `en.json` and `de.json`.

### Not included

Adding someone before they have asked, notifying owners of a request (it shows in the Users tab), and
access limited to single accounts.

## Phases

### Phase A: Contracts and storage

- **Status:** done
- **Started:** 2026-12-31 13:17
- **Ended:** 2026-12-31 13:21

Shared types, config (`INITIAL_OWNER`), both migrations, repositories for users and the connection.

### Phase B: Backend access and shared database

- **Status:** done
- **Started:** 2026-12-31 13:21
- **Ended:** 2026-12-31 13:45

Access middleware and mounting, finance database, locks, scheduler, settings, new routes.

### Phase C: Frontend

- **Status:** done
- **Started:** 2026-12-31 13:19
- **Ended:** 2026-12-31 13:45

Role state and guards, access page, Users tab, read-only states, texts.

### Phase D: Deployment files and docs

- **Status:** done
- **Started:** 2026-12-31 13:19
- **Ended:** 2026-12-31 13:45

- `scripts/start-local.sh` (also converts an existing `.env.dev.local`), `.env.example`,
  `docker-compose.example.yml` (`MALVA_INITIAL_OWNER`), the launcher, the dev proxy comment.
- `README.md` (variables, second-user test, restricting sign-in at the identity provider, restoring an
  owner by SQL), `docs/architecture.md`, `CLAUDE.md`, ADR 0003, and a new ADR 0007 for roles and the
  shared database.

### Phase E: Verification

- **Status:** done
- **Started:** 2026-12-31 13:38
- **Ended:** 2026-12-31 13:45

Full checks and the test below; commit and push to `main`, then watch CI. The version stays `0.1.0`
until the release: `create-tag` sets `1.0.0` and writes the notes, including the required env change.

## Execution

| Step                                                         | Agent             | Model/effort              | Wave | Write set                                                                                        | Reads     |
| ------------------------------------------------------------ | ----------------- | ------------------------- | ---- | ------------------------------------------------------------------------------------------------ | --------- |
| A1 contracts, config, migrations, repositories               | implementer       | sonnet/medium             | 1    | `shared/contracts/user.d.ts`, `backend/src/{config,db/migrations,repositories}`                  | this plan |
| B1 context, finance database, locks, scheduler, services     | implementer       | opus/medium (concurrency) | 2    | `backend/src/{db,bank-connections,import,statements,demo}`, `data-source.ts`                     | A1        |
| C1 role state, guards, interceptor, API service, access page | implementer       | sonnet/medium             | 2    | `frontend/src/app/core`, `app.routes.ts`, `features/{access,setup}`, i18n                        | A1        |
| D1 scripts, Compose, launcher                                | implementer-light | haiku/low                 | 2    | `scripts`, `.env.example`, Compose, `packages/launcher`                                          | A1        |
| B2 access middleware, routes, `app.ts`, `server.ts`          | implementer       | opus/medium (security)    | 3    | `backend/src/{middleware,routes}`, `app.ts`, `server.ts`                                         | B1        |
| C2 Users tab, settings tabs                                  | implementer       | sonnet/medium             | 3    | `features/settings`, i18n                                                                        | C1        |
| C3 read-only states                                          | implementer       | sonnet/medium             | 4    | `features/{panels,categories,transactions,accounts,bank-connections}`, `shared/components`, i18n | C1, C2    |
| D2 docs and ADRs                                             | implementer-light | haiku/low                 | 4    | `README.md`, `CLAUDE.md`, `docs/`                                                                | B2        |

## Verification

**Specs**

- Every route against no role, viewer, editor and owner, including `/API/Database/` spellings. The spec
  walks the registered routes and fails for one without an expected role.
- `INITIAL_OWNER` before and after setup; a different user can't set up; a restart with another value
  changes nothing after setup.
- Last owner: remove, downgrade, and two owners at once (against real PostgreSQL, since PGlite has a
  single connection).
- Two users syncing or importing at once: exactly one runs, the other gets `busy`.
- Settings are separate per user; both migrations run on an existing database without touching finance
  tables.

**By hand** with `pnpm start:local`

1. Set up as `local-dev@example.com` with the existing finance database: data is there, role is owner.
2. Restart with `DEV_AUTH_USER=second@example.com`: only the access page; request access.
3. As owner grant viewer, then editor. As the second user check that the controls match the table, and
   that direct API calls beyond the role get `403`.
4. Remove the second user: their next request is refused.
5. Start the launcher in `local` and `demo`: opens as owner, no user management.

Finally `pnpm format:fix`, `format:check`, `lint`, `test` and `build`, all without warnings.

## After the merge

The home server needs `INITIAL_OWNER` instead of `ALLOWED_USERS` before it gets the new version,
otherwise Malva won't start. Its Compose file is outside this repository, so this is not part of the
plan.

## Notes from the implementation

- The test by hand ran against a throwaway PostgreSQL with a 0.1.0 installation and the demo data,
  not against the existing dev database.
- The two-owner races ran against real PostgreSQL 17 as a one-off script; they are not part of CI.
- `/api/banks` is owner only: just the wizard for a new bank connection uses it.
- Usernames are kept out of the request log (`middleware/hide-usernames.ts`).
- Open: two owners who link the same new bank account from two old dialogs at the same time can create
  the account twice (`PUT /api/bank-connections/:id/accounts` has no `expected` value to compare).
