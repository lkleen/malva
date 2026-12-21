# CAMT bank sync — statement upload first, FinTS (HKCAZ) once the product ID arrives

Status: done. PR 1 = Phases A–D. Phases E–F (the FinTS sync) moved on 2026-12-19 to
`docs/plans/20261219-bank-connections-implementing.md`, which builds them together with the bank
connections UI.

## Context

ADR 0004 removed the FinTS/MT940 sync (it imitated Hibiscus checksums) and decided to rebuild a
**read-only** sync on CAMT against Malva's own schema. `docs/architecture-decisions.md` left open:
transport, product registration, duplicate detection. The DK product registration is applied for
but not completed, so nothing can talk to a bank yet.

Decided with the user (2026-12-10):

- **Two PRs, one plan.** PR 1: CAMT parser + merge/dedupe core + uploading camt.052/053 files
  exported from online banking — useful today. PR 2: FinTS transport (HKCAZ statements, HKSAL
  balance) with `lib-fints`, credentials, TAN flow, scheduler — built against a fake, live once the
  product ID arrives.
- **Duplicates:** bank reference when both rows have one, otherwise a counted fingerprint.
- **New dependency:** `fast-xml-parser` 5 (MIT) in `packages/backend`.
- **Unknown IBAN:** the account is created from the statement.
- Read-only stays absolute: nothing in either PR may send an order to the bank.

## Shared core (PR 1, reused by PR 2)

New folder `packages/backend/src/statements/`:

- `statement.ts` — the transport-neutral model both paths produce:
  `ParsedStatement { account: { iban, bic, holderName, currency }, kind: 'report' | 'statement',
from, to, openingBalance?, closingBalance?: { amount, date }, entries: StatementEntry[] }`;
  `StatementEntry` carries exactly the `transactions` columns it fills plus `bank_reference`.
- `camt-parser.ts` — `parseCamt(xml: string): ParsedStatement[]` with `fast-xml-parser`
  (namespace prefixes removed, arrays forced for `Stmt`/`Rpt`/`Ntry`/`TxDtls`/`Ustrd`). Accepts
  `camt.052.001.02–08` (`BkToCstmrAcctRpt/Rpt`, kind `report`) and `camt.053.001.02–08`
  (`BkToCstmrStmt/Stmt`, kind `statement`); anything else throws `CamtFormatError` (code
  `unsupported-format`, `invalid-xml`). One row per `Ntry` (as MT940/Hibiscus had). Mapping:
  - `booking_date` ← `BookgDt/Dt|DtTm`, `value_date` ← `ValDt/Dt|DtTm` (fallback to booking date is
    _not_ allowed — missing → throw), `amount` ← `Amt` signed by `CdtDbtInd`
  - counterparty from `TxDtls/RltdPties` + `RltdAgts`: for DBIT the creditor, for CRDT the debtor
    (`Nm`, `Acct/Id/IBAN|Othr/Id`, agent `BICFI|BIC`; v08 nests under `Pty`)
  - `purpose` ← `RmtInf/Ustrd` elements concatenated in order; `booking_text` ← `AddtlNtryInf`;
    `transaction_code` ← `BkTxCd/Prtry/Cd`; `purpose_code` ← `Purp/Cd`; `end_to_end_id`,
    `mandate_id` ← `Refs` (`NOTPROVIDED` → null); `creditor_id` ← creditor scheme id;
    `bank_reference` ← `Ntry/AcctSvcrRef`, else `TxDtls/Refs/AcctSvcrRef`
  - `pending` ← `Sts` (`PDNG`, or `Sts/Cd` in v08) — only reports carry pending entries
  - balances: `OPBD`/`PRCD` opening, `CLBD` closing; `transactions.balance` is a running balance
    from the opening balance in document order, `null` when the statement has none
- `statement-merge.ts` — `mergeStatement(tx: Db, accountId, statement): MergeCounts` (pure decision
  function `planMerge(stored, incoming)` separate from the SQL, for specs):
  1. window = `[min(entry booking_date), statement.to]`; load stored rows of the account in it
  2. booked entries: a stored row with the same `bank_reference` is a duplicate; otherwise match on
     the fingerprint `booking_date | amount | upper(counterparty_account without spaces)` — no
     purpose, so Hibiscus rows (formatted differently) still match. Counted as a multiset: insert
     `incoming − stored` per fingerprint, so identical bookings on one day are kept
  3. pending entries: delete the account's stored pending rows in the window, insert the incoming
     pending ones (a report replaces the bank's pending view; their comment/category are lost —
     documented)
  4. account balance: set `accounts.balance`/`balance_date` from `closingBalance` only when its date
     is ≥ the stored `balance_date`
     Runs inside the caller's transaction after `LOCK TABLE transactions IN SHARE ROW EXCLUSIVE MODE`,
     so an upload and a sync of the same database cannot interleave (race safety at the DB, works on
     PGlite too).
- `statement-service.ts` — `preview(files)` and `import(files)`: parse, resolve each statement's
  account by IBAN (unique match; several accounts with that IBAN → `ambiguous-account`), create the
  account when none exists, merge everything in **one** DB transaction, all-or-nothing. Refuses
  `demo-mode`; wraps the write in `whileUserBusy` (`db/user-activity.ts`) → `busy`.

## Phases

### Phase A — Schema, contract, parser and merge core (PR 1)

- **Status:** done
- **Started:** 2026-12-10 12:52
- **Ended:** 2026-12-10 14:20

Deviations: preview runs the real import in a rolled-back transaction (exact counts across
overlapping files); fingerprint match only when at least one side has no `bank_reference`;
Hibiscus `konto.saldo_datum` mapped to `balance_date`; `insertRows` moved to `db/insert-rows.ts`.

- Migration `db/migrations/user/0002-statement-import.ts` (append to `index.ts`):
  `transactions.bank_reference TEXT`, index `(account_id, booking_date)`;
  `accounts.balance_date DATE`. Follow the `transactions-table` skill: add `bank_reference` to
  `TRANSACTION_COLUMNS` and `TransactionRow` (shown as stored, or listed as a not-displayed column
  per the skill) and `balance_date` to `AccountRow`; update the Hibiscus import column lists
  (`import/hibiscus-mapping.ts`, `ACCOUNT_COLUMNS`/`TRANSACTION_COLUMNS` there) to write `null`.
- Contract `packages/shared/src/contracts/statements.d.ts`: `StatementFile { name, xml }`,
  `StatementPreview` (per statement: file, IBAN, account `{ id } | { create: true }`, kind, period,
  `entries`, `new`, `duplicates`, `pending`), `StatementImportResult`, `StatementImportError`
  (`demo-mode | busy | invalid-xml | unsupported-format | ambiguous-account`, plus `file`).
- `statements/` modules above with Vitest specs: parser against hand-written fixtures for 052.02,
  052.08, 053.02, 053.08 (batch entry, pending entry, NOTPROVIDED, missing value date → error);
  `planMerge` table tests (ref match, fingerprint multiset, Hibiscus row without ref, pending
  replace); merge + service specs on PGlite (`db/test-db.ts`, `repositories/testing/seed.ts`),
  including re-importing the same file → 0 new, and two concurrent imports → no duplicates.

### Phase B — Statement upload API (PR 1)

- **Status:** done
- **Started:** 2026-12-10 12:52
- **Ended:** 2026-12-10 14:20

- `routes/statements.ts`, mounted at `/api/import/camt` in `server.ts`, deps object like
  `routes/import.ts`: `POST /preview` and `POST /` with body `{ files: StatementFile[] }` (1–20
  files, zod strict; JSON fits the existing 10 MB limit — no multipart lib). Error mapping like
  `importErrorOf()`: 400 for parse errors with the file name, 409 `busy`/`demo-mode`/
  `ambiguous-account`.
- Route spec in the style of `routes/import.spec.ts` (real service, PGlite, `fetch`).

### Phase C — Upload UI (PR 1)

- **Status:** done
- **Started:** 2026-12-10 12:52
- **Ended:** 2026-12-10 14:20

- `features/import/camt-import/` component on the Settings → Import tab, below the Hibiscus
  import (which stays hidden once the database holds data; the CAMT part shows always, except demo).
  File input (`accept=".xml"`, multiple) plus a drop zone; files read with `File.text()`; Preview
  shows a row per statement (IBAN, account label or "new account", period, new / duplicates /
  pending); Import button; result and error notices with the existing `app-form__notice` classes.
- `ApiService.previewCamt` / `importCamt`; an "Import statement" link on each account card in
  `features/accounts/` to the tab, and the balance date shown on the card.
- i18n `import.camt.*` in `en.json` and `de.json`; ZIP archives are not accepted (hint text: unpack
  first).

### Phase D — Docs and PR 1

- **Status:** done
- **Started:** 2026-12-10 13:00
- **Ended:** 2026-12-10 14:30

- `docs/architecture.md`: data model (`bank_reference`, `balance_date`), API table, Bank sync
  section (CAMT upload, dedupe rule, pending rule, write scope). ADR 0004 updated in place
  (transport and dedupe decided); open items removed from `docs/architecture-decisions.md`.
- Branch `camt-statement-upload`, PR against `main` (after the user asks to commit/push).

### Phase E — FinTS transport against a fake (PR 2, after PR 1 is merged)

- **Status:** skipped (moved to `20261219-bank-connections-implementing.md`)
- **Started:**
- **Ended:** 2026-12-19 17:45

Refined in detail before it starts; the shape, ported from the old sync (`git show afea6df^:…`):

- `lib-fints` (pinned 1.5.3, LGPL-2.1) back as a backend dependency; `sync/fints-session.ts`
  takes the `FintsProductId | null` that `server.ts` resolves at startup (`fints/product-id.ts`:
  `FINTS_PRODUCT_ID`, else the ID an official build embedded; never another product's, never in
  git) — every bank dialog throws while it is `null`; `getAccountStatements(account, from, to, true)` (HKCAZ,
  camt.052) mapped from lib-fints `Statement` to `ParsedStatement`, then `mergeStatement`;
  balance via HKSAL. Only statement, balance and dialog/TAN segments are ever used.
- Ported nearly as-is: `pending-tan-registry.ts`, the TAN/order loop, `sync-service.ts`,
  `scheduler.ts`, the TAN dialog, sync banner, status store, bank-connection dialog.
- Migration `0003-bank-sync.ts`: `bank_connections` (PIN AES-256-GCM via `db/credential-crypto.ts`,
  `banking_information` jsonb, interval, enabled, paused reason, last status),
  `bank_connection_accounts` → `accounts.id`, `sync_runs`.
- Run lock per connection in process (single container) on top of the merge's table lock.
- Open, to decide when Phase E is refined: where the PIN lives in `local` mode (today's crypto key
  there is throwaway) and whether the scheduler runs there.

### Phase F — Live sync once the product ID arrives

- **Status:** skipped (moved to `20261219-bank-connections-implementing.md`)
- **Started:**
- **Ended:** 2026-12-19 17:45

The registration arrived on 2026-12-14. Its handling is done ahead of this phase (branch
`fints-product-id`): repository secret `FINTS_PRODUCT_ID`, embedded by the release workflow into
the GHCR image and the archives, `FINTS_PRODUCT_ID` in `local.env` for local runs. Left: end-to-end
against the user's bank, docs and ADR updated.

## Execution

| Step | Agent             | Model/effort  | Wave | Write set                                                                                                                   | Reads                                                  |
| ---- | ----------------- | ------------- | ---- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| A1   | implementer       | opus/high     | 1    | `statements/camt-parser*`, `statements/statement.ts`, fixtures, backend `package.json`                                      | this plan, CAMT schemas                                |
| A2   | implementer       | opus/high     | 1    | migration 0002, `statements/statement-merge*`, `statement-service*`, shared `statements.d.ts`, column lists in repos/import | `import/import-service.ts`, `transactions-table` skill |
| B    | implementer-light | sonnet/medium | 1    | `routes/statements*`, `server.ts`                                                                                           | `routes/import.ts` + spec                              |
| C    | implementer       | sonnet/medium | 1    | `features/import/camt-import/`, `features/accounts/`, `api.service.ts`, i18n                                                | `hibiscus-import` component, contract                  |
| D    | main session      | —             | 2    | docs, ADR                                                                                                                   | —                                                      |

Deviation: the main session wrote the pinned contracts first (`statements/statement.ts`,
`shared/contracts/statements.d.ts`) and added `fast-xml-parser`, so A1, A2, B and C run in one wave.

## Verification

- `pnpm format:fix && pnpm format:check && pnpm lint && pnpm test && pnpm build`, all green.
- Golden check (local, nothing committed): export a camt.053 from online banking for a period
  already present from the Hibiscus import → preview shows **0 new**; a period running past the
  last import → only the missing days are new; importing twice → second run 0 new.
- `pnpm start:local`: upload in the browser, check the transactions table, the account balance and
  balance date; demo mode shows no upload and the API answers `409 demo-mode`.
