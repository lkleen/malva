# CLAUDE.md — Malva

Malva: self-hosted, open-source personal-finance web app with its own PostgreSQL schema (or an
embedded PGlite database for one machine). [Hibiscus](https://www.willuhn.de/products/hibiscus/)
databases are only an import source. See [docs/architecture.md](docs/architecture.md) for the data
model and package layout.

## Always loaded

@../claude-config/core.md
@../claude-config/checklist.md

## Context loading rules

Load context files on demand based on the task. All paths are relative to the project root and are
deliberately **not** `@` imports — an `@` import is expanded into every session.

Skills containing a `.copied-from-claude-config` file are copies from `../claude-config/skills/`. Never
edit them here — edit the skill in `claude-config` and re-run `pnpm run copy-skills` there.

| Task type                                                                   | Load                                                                   |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Project structure, data model, package boundaries                           | `docs/architecture.md`                                                 |
| Data sources, demo data, launcher, release packaging                        | `docs/architecture.md`                                                 |
| Backend routes, repositories, the DB client                                 | `docs/architecture.md`                                                 |
| Forward-auth contract, roles, `INITIAL_OWNER`, `docker-compose.example.yml` | `docs/architecture.md#authentication`                                  |
| Build commands, local dev, environment setup                                | `web-toolchain` skill                                                  |
| Dependencies, `pnpm-workspace.yaml`, lockfile, pnpm version                 | `pnpm` skill                                                           |
| Layout, flexbox, responsive design, CSS conventions                         | `frontend` skill                                                       |
| Component architecture, signals, DI, i18n                                   | `frontend-angular` skill                                               |
| User-facing error, warning and failure texts, error codes shown in the UI   | `user-error-messages` skill                                            |
| Unit tests (`*.spec.ts`), fake timers, stubs, test log output               | `vitest` skill (Angular rendering: `frontend-angular` skill)           |
| Test runner setup, isolation, parallel or order-dependent tests             | `unit-testing` skill + `vitest` skill                                  |
| Log statements, log levels, trace ids, request logging, redaction           | `logging` skill + `pino` skill + `logging-project` skill               |
| Log storage, retention, `LOG_LEVEL`                                         | `logging-project` skill                                                |
| Finding out why a request failed from its trace id                          | `log-trace-analysis` skill                                             |
| Choosing or changing a log store, collector or log UI                       | `log-consumer` skill, then `fluent-bit`, `victorialogs`                |
| Querying VictoriaLogs                                                       | `victorialogs-query` skill                                             |
| CDK overlays, a11y, virtual scroll, drag-drop                               | `frontend-angular-cdk` skill                                           |
| Dockable panels, splitters, popout windows, saved panel layouts             | `angular-docking-layout` skill                                         |
| Tokens, theming, dark mode                                                  | `frontend-theming` skill                                               |
| Creating or modifying a theme file                                          | `frontend-theming` skill + `frontend-theming-custom` skill             |
| Transactions table — columns, `/api/transactions`, grid sort/filter/group   | `transactions-table` skill (`.claude/skills/transactions-table`)       |
| Any table or grid work (`p-table`, `p-treetable`)                           | `angular-primeng-table` skill (`.claude/skills/angular-primeng-table`) |
| Architecture decisions, ADRs (`docs/adr/`)                                  | `adr` skill                                                            |
| Planning / plan mode (writing or updating a plan)                           | `plan-mode` skill                                                      |
| Executing an approved plan                                                  | `plan-execution` skill (`.claude/skills/plan-execution`)               |
| Cutting a release, release notes                                            | `release-notes` skill + `next-tag` skill                               |

**No Angular Material.** This project uses `@angular/cdk` primitives plus the custom token/component
system described in the `frontend-theming`/`frontend-theming-custom` skills — do not add
`@angular/material` as a dependency.

**Tables are PrimeNG.** This project's table library is PrimeNG (`p-table`, `p-treetable`) — see the
`angular-primeng-table` skill. There is **no ag-Grid Enterprise licence** for this project, and
ag-Grid Community cannot do tree data, so ag-Grid was removed rather than kept as a second option:
do not reintroduce `ag-grid-angular`/`ag-grid-community`. Every table uses `<app-data-table>`
(`packages/frontend/src/app/shared/components/data-table/`); new table features go into that
component (switchable, with replaceable default lambdas), never into a feature. Never put `<p-table>`
in a feature template. The table still follows the active theme through the CSS bridge in
`src/styles/_primeng-table.scss`.

**Stay on PrimeNG 21.** It pairs with Angular 21 (`primeng@22` peers Angular 22) and, unlike 22, is
MIT-licensed. PrimeNG 22 moved to the commercial PrimeUI model, whose free Community tier requires a
small-company profile this project cannot assume — so a 21 → 22 bump is a licensing decision, not a
version bump. Raise it, never do it silently.

## Releases

- **Release branch:** `main`, pushed to the remote `origin`.
- **Release notes:** `packages/frontend/src/release-notes/en.json` and `packages/frontend/src/release-notes/de.json`.
- **Languages:** write English first, then translate to German. Use the tone of
  `packages/frontend/src/i18n/de.json`.
- **Entry format:** `{ "version", "date", "sections": [{ "category", "items": string[] }] }`, newest
  first; categories `features`, `changes`, `bugfixes`, in that order, empty ones left out.
- **Audience:** people who use or host Malva, not developers.
- **Format command:** `pnpm format:fix` after editing the notes files.
- **Version files:** `packages/backend/package.json` is the only version source; the other packages stay at `0.0.0`.
- Every release needs an entry in both languages; CI refuses a tag without one.

## Project checklist

In addition to `@../claude-config/checklist.md`:

- **Work directly on `main`, no pull requests.** Don't create feature branches or PRs in this project.
- **Finish and push before starting something new.** When a task is done and all checks pass, commit
  it and push it to `main` without asking (this overrides the "never automatically commit or push"
  rule in `checklist.md`, for this repository only). Then watch CI.
- **A new task while another is unfinished is probably a mistake.** The user works in several
  sessions on different projects and sometimes writes in the wrong one. When a request would start
  something new while work here is unfinished or not pushed, don't start it: say what is still in
  progress and ask whether the request was meant for this session. Questions about the current task
  and corrections to it are not new tasks.
- **Test with `pnpm start:local` by default** (frontend on http://localhost:4200), including tests by the
  user such as a bank sync. The home server and the launcher come later, only when the test is about
  them.
- **GitHub account.** Several GitHub accounts are signed in on this machine and the active one
  changes regularly. This project belongs to the account `lkleen`: when a push or `gh` call fails
  with a 403 (or runs as another account), run `gh auth switch --user lkleen` and retry.
- **Never commit real banking data or credentials.** `*.sql`, `*.sql.gz`, and every `.env*`
  (except `.env.example`) are gitignored as a safety net — keep it that way.
- **License is AGPL-3.0-only.** Only dependencies compatible with it (permissive, LGPL, GPL-3.0)
  may be added. Code ported from Hibiscus keeps its GPL-2.0-or-later SPDX header and copyright
  line.
- **The bank sync is part of Malva, and it is read-only.** CAMT upload and the FinTS sync with
  bank connections in the Accounts view are both in (plan of record:
  `docs/plans/20261219-bank-connections-implementing.md`). It fetches statements and
  balances, nothing else. Never add anything that sends an order to the bank (transfers, standing
  orders, direct debits, scheduled orders); payments belong to a separate fork. See `docs/architecture.md#bank-sync`.
- **Banking credentials never leave the backend.** The PIN is stored only AES-256-GCM encrypted
  (`CREDENTIALS_KEY`), never returned by the API, never logged; TANs and photoTAN images live in
  memory only. The FinTS product ID stays out of git, docs, tests and logs (see README.md,
  "FinTS product ID").
- **Never weaken the auth contract.** The backend must refuse every request without both a valid
  identity header and a matching `INTERNAL_PROXY_SECRET`, unconditionally — no `APP_ENV` (or any
  other) flag may add a bypass. Every API route declares its minimum role, and `app.spec.ts` fails
  for a route that does not. See `docs/architecture.md#authentication`.
- **Never publish the app's port in a Compose file.** Only a fronting proxy service may publish a
  port; the app itself stays on an internal Docker network in every shipped Compose file.
- Keep `docs/architecture.md` in sync when the data model, routes, or auth contract change.
- **Schema changes are migrations.** Never edit an applied migration in
  `packages/backend/src/db/migrations/`; add the next version. Migrations are `.ts` modules
  (`*.sql` is gitignored).
- **Theming**: six named theme identities — `malva` (the default for new visitors), `default`
  (labelled "Classic"), `greenbar`, `vault`, `private`, `telex` — selected via a `theme-[name]` class
  on `<html>`, plus an independent light/dark axis via a
  `.dark-mode` class that coexists with the identity class. See `ThemeService`
  (`packages/frontend/src/app/core/services/theme.service.ts`): `setTheme(name)` changes identity,
  `setDarkMode(bool)` / `toggleDarkMode()` change the axis. `dark` is NOT a theme identity — every
  identity supports both light and dark; do not reintroduce a two-theme light/dark model. Each
  theme sets `color-scheme` directly (light in the base `:root.theme-[name]` block, dark in
  `:root.theme-[name].dark-mode`) for native form-control rendering. This matches the general
  contract in the `frontend-theming` skill — see that skill for the full token list before
  adding or modifying a theme.
