# Bank connections and the FinTS sync

Status: implementing (PR 1 merged 2026-12-21; PR 2 started 2026-12-21). Takes over Phases E–F of `20261210-camt-bank-sync-done.md` and builds them
together with the bank connections UI from the mockup.

## Context

CAMT upload works today (`statements/`, ADR 0004). The FinTS sync was planned as the second
transport but is not built. The product registration arrived on 2026-12-14; comdirect accepted it
on 2026-12-19 (`packages/backend/scripts/fints-probe.mts`: dialog init, TAN method 902 photoTAN,
5 accounts). The probe showed what the sync has to cope with: every account is reported as
"Miscellaneous", the Visa card has a card number instead of an IBAN and is listed twice, and the
Depot has only an account number. That is why accounts now carry a user-chosen `type`
(migration 0003).

Mockup: the "Malva bank connections mockup" artifact (Accounts view, five-step wizard,
connection settings). Decided with the user (2026-12-19):

- Bank logins live in the **Accounts view**; accounts are **grouped by bank connection**, the rest
  under "Other accounts".
- A new connection is a **step-by-step wizard** in a dialog: bank → login → TAN → accounts → sync.
- The **PIN is stored encrypted** so automatic sync can run; **interval per connection** (off /
  every 6 h / daily / weekly) plus "Sync now".
- Bank accounts are **matched to Malva accounts by IBAN**; the user reviews the list before saving.
- Problems (TAN renewal, failed sync) show **on the connection** itself.
- The account **type is the user's choice**; the wizard only suggests one.
- Read-only stays absolute: only statement, balance and dialog/TAN segments are ever sent.

## Decisions (accepted by the user on 2026-12-20)

The user accepted every proposal below; the plan is built on them.

1. **Bank directory for step 1.** The DK institute list (with the FinTS URLs) probably may not be
   redistributed in a public repository, so Malva does not use it. Decided: search
   by name, BLZ or BIC over the Bundesbank BLZ file (public), filtered to head offices and stored
   as a generated JSON asset; the FinTS URL is entered by hand, pre-filled from a small,
   hand-maintained `fints/known-servers.ts` (comdirect, …) that users can extend by PR.
2. **Key in `local` mode.** `local` has no `CREDENTIALS_KEY` today. Decided: the launcher
   creates a random key file in its data folder on first start (mode 0600) and passes it to the
   backend as `CREDENTIALS_KEY`; `local` then requires the key like `postgres`. `demo` gets no bank
   connections (`409 demo-mode`), so it needs no key.
3. **Interval semantics.** Decided: "every N" counted from the last successful sync, checked by a
   one-minute scheduler tick; no fixed clock times.
4. **First sync depth.** Decided: as far back as the bank allows (the BPD's maximum for HKCAZ),
   with the wizard option "only since the last transaction in Malva"; the merge drops duplicates
   either way.
5. **Removing a connection.** Decided: deletes the login, the PIN and the sync history; accounts
   and transactions stay and move to "Other accounts".
6. **Accounts without IBAN** (credit cards, Depot). Decided: link them by account number and
   sub-account; credit cards are synced only if `lib-fints` supports the bank's card statement
   (DKKKU) read-only, otherwise listed as "can't be synced yet" like securities. Two bank entries
   with the same account number (the Visa listed twice) are shown once.
7. **Several logins at the same bank** are separate connections and separate groups.

## Data model (migration `0004-bank-connections.ts`)

- `bank_connections`: `id`, `bank_code` (BLZ), `bank_name`, `server_url`, `login_name` (the
  online-banking user ID), `customer_id` (nullable, when it differs), `tan_method` (the bank's
  security function code) and `tan_medium` (nullable), `pin_encrypted` (nullable; NULL when
  automatic sync is off), `banking_information` (jsonb, the BPD/UPD `lib-fints` reloads),
  `sync_interval` (`off` | `6h` | `daily` | `weekly`), `paused_reason` (nullable: `tan-required`,
  `pin-rejected`, `consent-expired`), `consent_valid_until` (nullable date), `last_sync_at`,
  `last_sync_status`, `created_at`.
- `accounts`: `bank_connection_id` (nullable FK, `ON DELETE SET NULL`), `bank_account_number`,
  `bank_subaccount` (nullable; the bank's identity of the account, also for accounts without IBAN).
  Unique `(bank_connection_id, bank_account_number, bank_subaccount)`.
- `sync_runs`: `id`, `bank_connection_id` (FK, cascade), `trigger` (`manual` | `scheduled` |
  `setup`), `started_at`, `ended_at`, `status` (`ok` | `failed` | `tan-required`), `new_count`,
  `error_code`. Kept for the last 50 runs per connection.
- Contract `packages/shared/src/contracts/bank-connections.d.ts`; `AccountRow` gains
  `bank_connection_id`. The PIN never appears in any contract, only `has_pin: boolean`.

## Phases

### Phase A — Schema, contracts, repositories

- **Status:** done
- **Started:** 2026-12-20 21:05
- **Ended:** 2026-12-20 21:08

- Migration 0004 as above, registered in `user/index.ts`; Hibiscus import, CAMT import, demo
  generator and test seed write the new account columns as NULL.
- `repositories/bank-connection.ts` (list with linked accounts and last run, get, create, update
  settings with `{expected, next}`, set/clear PIN, link accounts, delete) and
  `repositories/sync-run.ts` (start, finish, list recent, prune). Specs on PGlite.
- `fints/pin-crypto.ts` on top of `db/credential-crypto.ts` (AES-256-GCM, `CREDENTIALS_KEY`).
- Decision 2: `CREDENTIALS_KEY` required in `local` mode; launcher key file.

### Phase B — FinTS session (backend, against a fake)

- **Status:** done
- **Started:** 2026-12-21 12:10
- **Ended:** 2026-12-21 12:25

- `lib-fints` 1.5.3 is already a dependency (probe). `fints/fints-session.ts` wraps it and exposes
  only: `synchronize()` (BPD/UPD, accounts, TAN methods), `selectTanMethod()`, `getStatements(account,
from, to)` (HKCAZ camt.052, parsed with our `parseCamt` when `lib-fints` hands out the XML,
  otherwise mapped from its `Statement` to `ParsedStatement`) and `getBalance(account)` (HKSAL).
  It throws when the product ID is `null`. A spec fails if the module references any `lib-fints`
  order interaction (transfers, standing orders, direct debits).
- TAN handling ported from the old sync (`git show afea6df^:packages/backend/src/sync/…`):
  `pending-tan-registry.ts` (in memory, single process), decoupled approval (pushTAN/app) by
  polling, photoTAN image held in memory only, plain TAN (SMS/mobile). chipTAN flicker answers
  `unsupported-tan-method`.
- `fints/fake-bank.ts`: a scripted `FintsSession` double for the service and route specs.
- Probe: reuse the session module in `scripts/fints-probe.mts` so the probe tests the real code.

### Phase C — Setup flow, sync service, scheduler (backend)

- **Status:** done
- **Started:** 2026-12-21 12:20
- **Ended:** 2026-12-21 12:45

- `bank-connections/setup-service.ts`: a setup session per user in memory (expires after 15 min,
  one at a time per user): start (bank, URL, login, PIN) → TAN methods → TAN challenge → bank
  accounts with the IBAN/account-number match and a suggested type (card number → credit card,
  `Miscellaneous` → none) → complete (links: existing account / new account / skip, interval,
  first-sync depth, store PIN yes/no). Complete writes the connection and accounts in one
  transaction, then starts the first sync.
- `bank-connections/sync-service.ts`: one run per connection at a time (in-process lock, `409
busy` otherwise), inside `whileUserBusy`. Window: from the last booked transaction minus 10 days
  (or the first-sync depth) to today; `mergeStatement` per linked account in one transaction;
  HKSAL updates `balance`/`balance_date`. Records a `sync_runs` row; a TAN needed during a
  **scheduled** run pauses the connection (`paused_reason`) instead of waiting; a manual run shows
  the TAN dialog. A rejected PIN clears nothing but pauses with `pin-rejected`.
- `bank-connections/scheduler.ts` (ported shape): one-minute tick, users one after another, due
  connections by interval and last sync; never overlaps ticks; skips paused connections and
  connections without a PIN; at most 4 unattended runs per connection and day. Runs in
  `postgres` and `local`, never in `demo`.
- Specs: the setup state machine with the fake bank, a TAN-required scheduled run, two concurrent
  "Sync now" calls (one `409 busy`), a CAMT upload during a sync (serialized by the merge's table
  lock), expiry of an abandoned setup session.

### Phase D — API

- **Status:** done
- **Started:** 2026-12-21 12:50
- **Ended:** 2026-12-21 13:15

`routes/bank-connections.ts`, all refusing `demo-mode`, zod-validated, errors mapped like
`routes/statements.ts`:

| Route                                         | Purpose                                                     |
| --------------------------------------------- | ----------------------------------------------------------- |
| `GET /api/banks?q=`                           | bank directory search (decision 1)                          |
| `POST /api/bank-connections/setup`            | start a setup: bank, URL, login, PIN → TAN methods          |
| `POST /api/bank-connections/setup/tan-method` | choose the method → challenge or done                       |
| `GET /api/bank-connections/setup/challenge`   | the open challenge (photoTAN image as data URL, decoupled)  |
| `POST /api/bank-connections/setup/tan`        | answer a TAN / confirm a decoupled approval                 |
| `GET /api/bank-connections/setup/accounts`    | bank accounts with match and suggested type                 |
| `POST /api/bank-connections/setup/complete`   | save links, interval, PIN choice; start the first sync      |
| `DELETE /api/bank-connections/setup`          | cancel                                                      |
| `GET /api/bank-connections`                   | connections with status, linked account ids, next sync      |
| `PUT /api/bank-connections/:id/settings`      | interval, TAN method (`{expected, next}`)                   |
| `PUT /api/bank-connections/:id/pin`           | store a new PIN; `DELETE` forgets it (interval becomes off) |
| `PUT /api/bank-connections/:id/accounts`      | change links (wizard step 4 reused)                         |
| `POST /api/bank-connections/:id/sync`         | "Sync now" (PIN in the body when none is stored)            |
| `GET /api/bank-connections/:id/runs`          | recent syncs                                                |
| `GET/POST /api/bank-connections/:id/tan`      | the challenge of a running sync / its answer (renewal too)  |
| `DELETE /api/bank-connections/:id`            | remove (decision 5)                                         |

Route specs in the style of `routes/statements.spec.ts` with the fake bank.

### Phase E — Accounts view grouped by connection (frontend)

- **Status:** done
- **Started:** 2026-12-20 21:05
- **Ended:** 2026-12-20 21:08

- `features/accounts/`: groups per connection (header: bank name, login, last/next sync, status
  chip, "Sync now", ⋮ menu) and "Other accounts"; the notice on a paused connection ("The bank
  needs a new TAN" → TAN dialog); balance date and "may be outdated" when older than the last
  sync; "Add bank connection" button. Keeps the type dropdown. Demo: no button, one group.
- `core/services/bank-connections.service.ts` (signals), polling the list every 30 s while a sync
  runs.
- Can start right after Phase A with a stubbed API; only the grouping needs `bank_connection_id`.

### Phase F — Wizard and connection settings (frontend)

- **Status:** done
- **Started:** 2026-12-21 12:10
- **Ended:** 2026-12-21 13:05

- `features/bank-connections/setup-wizard/`: CDK dialog, five steps as in the mockup, focus moved
  to each step's heading, the step list as `aria-current`. Step 3 shows the photoTAN image, a
  TAN field, or "waiting for approval" with polling; step 4 the match table with the suggested
  type; step 5 interval, first-sync depth, summary.
- `features/bank-connections/connection-settings/`: login (read-only), PIN stored / change /
  forget, TAN method, interval, linked accounts (opens step 4), recent syncs, remove.
- `features/bank-connections/tan-dialog/` for "Sync now" and renewal (reuses step 3).
- i18n `bankConnections.*` in `en.json` and `de.json`. Component specs for the step logic and
  the error states (`pin-rejected`, `unsupported-tan-method`, `busy`, `conflict`).

### Phase G — Docs, live tests, release

- **Status:** in progress (docs done; comdirect tested live on 2026-12-23; the second bank is open)
- **Started:** 2026-12-21 13:20
- **Ended:**

- `docs/architecture.md`: data model, API table, Bank sync section (FinTS transport, setup,
  scheduler, PIN handling, single-process limits); ADR 0004 updated in place (FinTS live, PIN
  storage, `local` key); README status line and `CREDENTIALS_KEY` row.
- Live: comdirect (photoTAN) and the user's second bank, run by the user with their own login;
  first sync against data already imported from Hibiscus → only the missing days are new.
- comdirect result: the first sync continued the Hibiscus data without duplicates or gaps (checked
  against the bank's running balances), and a second one right after it added nothing and needed no
  TAN. It had failed before because comdirect lists a credit card twice. Card entries have
  no bank reference and no balance, so they are matched by date and amount only.

## Pull requests

Deviations decided when PR 1 started (2026-12-20):

- The PIN is stored as `pin_ciphertext`, `pin_iv`, `pin_tag` (the shape `CredentialCrypto`
  returns), all set or all NULL; a CHECK requires a PIN for any interval other than `off`.
- `accounts_bank_account_unique` uses `NULLS NOT DISTINCT`, so user databases need PostgreSQL 15
  or newer (the dev compose and PGlite are newer already).
- PR 1 includes a read-only `GET /api/bank-connections` (from Phase D) so the grouped view has
  data. "Sync now", the ⋮ menu, the TAN action on the paused notice and "Add bank connection" come
  with Phase F in PR 2, when their API exists.
- PR 1 also switched `local` mode to the real `CREDENTIALS_KEY` (`data-source.ts`); the launcher
  keeps it in `<dataDir>/credentials.key` (mode 0600, created once, never regenerated).
- No `bank-connections.service.ts` yet: the Accounts page loads accounts and connections itself
  (`forkJoin`); the service with polling comes with "Sync now" in PR 2. `fints/pin-crypto.ts` was
  not needed: the repository takes and returns `EncryptedSecret` from `db/credential-crypto.ts`.

Changes when PR 2 was moved onto the current `main` (2026-12-23):

- The services are built in `bank-connections/create-bank-services.ts`; all logging goes through
  the pino logger, and error texts show the trace id.
- New codes `unreadable-answer` (an answer `lib-fints` could not read used to look like "nothing
  new") and `internal`. Return code 9340 counts as a wrong PIN, and a rejected login pauses the
  connection too.

Deviations decided when PR 2 started (2026-12-21):

- `lib-fints` parses CAMT itself and hands out `Statement` objects, not the XML, so the session
  maps them to `StatementEntry`; `parseCamt` is not reused. Credit cards use
  `getCreditCardStatements` (DKKKU), which `lib-fints` 1.5.3 offers read-only.
- The setup routes all answer one `BankConnectionSetupState` (`connecting`, `tan-method`, `tan`,
  `accounts`, `failed`), and `GET /api/bank-connections/setup` replaces the separate
  `setup/challenge` and `setup/accounts` routes; the wizard polls it while a bank dialog runs.
- A running sync is read with `GET /api/bank-connections/:id/sync` (`ConnectionSyncState`) and
  answered with `POST /api/bank-connections/:id/sync/tan`; `GET /:id/tan-methods` and
  `GET /:id/accounts` serve the settings dialog from the stored BPD/UPD.
- The internal session interface is `fints/fints-session.ts`; `lib-fints-session.ts` implements
  it and `fake-bank.ts` is the spec double. The TAN registry is keyed by a caller-built string
  (`<user>:setup`, `<user>:run:<id>`), since setup and sync both ask through it.
- Execution: B is split into B1 (`lib-fints-session`) and B2 (registry, fake bank); F starts in
  wave 1 against the contract; C follows in wave 2, D and the bank directory in wave 3.

- **PR 1** (branch `bank-connections-schema`): Phases A and E — schema, repositories, grouped
  Accounts view. Useful without FinTS: accounts can already be grouped once connections exist.
- **PR 2** (branch `fints-sync`): Phases B, C, D, F, G.

## Execution

| Step | Agent             | Model/effort  | Wave | Write set                                                                     | Reads                                                |
| ---- | ----------------- | ------------- | ---- | ----------------------------------------------------------------------------- | ---------------------------------------------------- |
| A    | implementer       | sonnet/medium | 1    | migration 0004, `repositories/bank-connection*`, `sync-run*`, contract, seeds | this plan, `repositories/account.ts`, migration 0003 |
| E    | implementer       | sonnet/medium | 2    | `features/accounts/`, `bank-connections.service.ts`, i18n                     | contract, mockup                                     |
| B    | implementer       | opus/high     | 2    | `fints/fints-session*`, `fints/fake-bank.ts`, `fints/pending-tan-registry*`   | old sync (`afea6df^`), `lib-fints` typings, probe    |
| C    | implementer       | opus/high     | 3    | `bank-connections/setup-service*`, `sync-service*`, `scheduler*`              | B's interfaces, `statements/statement-merge.ts`      |
| D    | implementer-light | sonnet/medium | 4    | `routes/bank-connections*`, `server.ts`, `api.service.ts`                     | `routes/statements.ts` + spec                        |
| F    | implementer       | opus/high     | 4    | `features/bank-connections/`, i18n                                            | mockup, `frontend-angular-cdk` skill, contract       |
| G    | main session      | —             | 5    | docs, ADR, README                                                             | —                                                    |

The main session writes the contract and the `FintsSession` interface first, so B, C and F can
work against them.

## Verification

- `pnpm format:fix && pnpm format:check && pnpm lint && pnpm test && pnpm build`, all green.
- The fake bank runs in specs only, never behind a runtime flag. In the browser, `pnpm start:local`
  against comdirect (the user logs in): the whole wizard, "Sync now", a paused connection showing
  the notice, removing a connection.
- Live with comdirect and the second bank (Phase G). Nothing sends an order: the spec in Phase B
  and a review of every `lib-fints` import.
