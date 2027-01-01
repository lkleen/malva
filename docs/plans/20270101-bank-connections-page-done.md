# Bank connections page with a dockable sync panel

Status: done

Mockup: approved by the user on 2027-01-01, drawn over the running app in the Browser pane (it is gone
after a reload; its content is under "Approved mockup").

## Context

The PIN/TAN overlay of a bank sync (`<app-tan-card>`) sits bottom right and shows only "The sync is
running"; the backend reports nothing more. Instead of centring the overlay, bank connections get
their own page, and the sync moves into a dockable panel that shows what happens.

Decided with the user:

- New page "Bank connections", above "Accounts" in the navigation: add, remove, sync.
- No sync overlay or dialog anywhere. PIN, TAN and progress are in the **Sync** panel. Other pages
  only show that the user is needed and link there.
- The panel shows Malva's steps **and** the bank's own texts with their codes.
- The Accounts page keeps the grouping by bank and a status label that links to the new page.
- The add wizard runs inside the page's main area.

Defaults chosen here:

- Messages of the last run per connection stay visible until the next run or a server restart.
- Leaving the page during the wizard ends the setup, as today.
- The footer's "TAN needed" only links to the panel. It no longer starts a sync by itself.
- The app-wide "unsaved changes" question stays a dialog.

## Approved mockup

- **Sidebar**: Overview, **Banks** (bank icon, short for the narrow rail), Accounts, Transactions,
  Categories. Red dot on Banks while a PIN or TAN is needed.
- **Toolbar**: title "Bank connections", no period picker; "Add bank connection" (owners, hidden while
  adding) and Panels.
- **Main panel**: one bordered card per connection with bank name, status chip, "Sync now" (disabled
  while it syncs) and a meta line (user ID, number of accounts, interval). The chosen card has the
  accent border and background.
- **Right side**, about 38 % wide: **Sync** above **Connection**, Sync slightly taller.
- **Sync panel**: bank name and chip; then what is needed (PIN field with "Start sync", TAN challenge,
  or the failure with "Sync again"); then the messages: time, mark (✓ done, • running, ✕ failed),
  step, and the bank's code and text below in small mono type.
- **Adding**: title, the five numbered steps and the current step's form replace the cards; Cancel,
  Back, Continue. The Sync panel says that the first sync will show there.
- **Accounts page**: bank heading with a status chip that is a link (›), no sync buttons, no Connection
  panel. Account details fill the right side; Recent transactions and History stay below.
- **Status footer**: "Sample Bank needs a TAN" in red, as a link.

Reuse the existing look: `.toolbar-control`, `.app-form`, the `account-group` chip and notice styles.

## Design

### First step: plan skill

In `../claude-config/skills/plan-mode/SKILL.md` (the source; never the copy) add a section "Mockups":
when a plan includes a mockup, settle the open questions, show the mockup and wait for the user's
approval **before** starting to write the plan; changes go into the mockup first. A mockup of an
existing app is based on its real, running layout and is checked visually before it is shown. Then run
`pnpm run copy-skills -- ../malva plan-mode` there: only this skill, because `claude-config` has
uncommitted changes to other skills that are not part of this work. Commit in `claude-config` only when the user
asks; its rules, unlike Malva's, do not allow it automatically.

### Backend: messages of a run

- **Contract** (`shared/src/contracts/bank-connections.d.ts`): `ConnectionSyncState` gets
  `messages: readonly SyncMessage[]`. `SyncMessage` is a union on `kind`, each with `seq` and `at`
  (ISO time): `connecting`, `tan-requested`, `tan-accepted`, `fetching` (account label), `fetched`
  (account label, count), `storing`, `done` (new count), `failed` (error code, `trace_id`),
  `bank` (code, text). Malva's steps carry no prose; the frontend translates them.
- **New `backend/src/bank-connections/sync-log.ts`**: in memory, last run per connection, capped at
  200 messages. Consecutive identical bank messages are dropped, since app approval is polled.
- **Bank texts**: `FintsSessionParams` gets `onBankAnswers`. `LibFintsSession.exchange()` calls it
  after every response, before its error check, with PIN and TANs removed by the existing
  `redact()`. Mirror it in `fints/fake-bank.ts`. The setup service passes a no-op.
- **`sync-service.ts`** records the steps in `begin`, `execute`, `fetch`, `store`, `recordFailure`
  and around the TAN prompt (manual, setup and scheduled runs).
  - The last message is recorded after `syncRuns.finish` and before the slot is released, so the
    first `running: false` answer is complete.
  - `state()` returns the log only if its run id is the run it reports. Removing a connection
    clears its log.
- **Privacy**: bank texts are never logged or written to the database, and only the existing
  sync-state route (editors and owners) returns them. Add specs for each of these rules.
- No migration and no new route.

### Frontend: page

- `features/bank-connections/bank-connections.{component,layout,routes}.ts`, route
  `:locale/bank-connections` with `draftGuard`. Copy the structure of `features/accounts/`.
- Layout `bank-connections`: main = connections list; right = **Sync** (new) above **Connection**
  (existing `connection-panel`, which already has settings, recent syncs and removal).
- The connection headers, notices and "Sync now" move from `accounts-list` into the new list.
  Choosing a connection goes through `ConnectionEditor.select()`, so unsaved input is still asked about.
- Navigation entry and bank icon (`shell.component.ts`, `nav-icon`) with a dot while a PIN or TAN is
  needed, also in the mobile drawer. Its accessible name says so.
- Add the view to `shared/docking/docked-views.ts` (Settings → Layouts).
- Links use `?connection=<id>&panel=sync`. The page applies it once docking is attached and the list
  is loaded, through `select()`, then removes the parameters. A link never starts a sync.
- Demo mode shows an explanatory empty state. Viewers see connections but no sync messages.

### Frontend: sync panel

- New `features/panels/sync-panel/`, built from `sync-prompt.component` and reusing
  `tan-challenge.component`. It shows the chosen connection's state, PIN field or TAN challenge,
  then the message list (time, icon, step; bank text with code below), then the result.
- "Sync now" chooses the connection, opens the panel and starts, or asks for the PIN first.
- `BankConnectionsService` keeps the final `ConnectionSyncState` when a run ends (today `finish()`
  drops it), using the existing ticket order. Choosing a connection loads its state once and follows
  a running sync, including one started by someone else or the scheduler.
- `BankSyncs` loses its prompt queue and focus handling. It keeps failures, announcements and "needs
  a PIN". The PIN lives only in its field and is discarded when another connection is chosen.
- A TAN request never takes the focus or switches the chosen connection by itself. It is announced
  (`LiveAnnouncer`), and the list, navigation and footer show it. Message list is `role="log"`.

### Frontend: wizard and clean-up

- `setup-wizard` drops `DialogRef` and the dialog classes for outputs `completed(id)` and
  `cancelled`, and replaces the list in the main panel. On completion the page chooses the new
  connection, opens the Sync panel and follows the first sync.
- Accounts page: remove sync, notices, "Add connection", the connection panel and `ConnectionEditor`.
  A saved layout that still contains the connection panel is dropped by the existing
  `isUsableLayout` check; cover that with a spec.
- Delete `tan-card.component.*`, `sync-prompt.component.*`, `bank-connection-dialogs.ts` and their
  use in `app.component`. Move `tan-challenge` out of `tan-card/`.
- Footer bank links lead to the new page. Move and add texts in `en.json` and `de.json`
  ("Bankverbindungen"), and remove unused keys.

### Docs

`docs/architecture.md` (Accounts page, new page, syncs in the frontend, FinTS sync, footer) and
ADR 0004 (bank texts: shown live, never stored). Release notes are written when a release is cut.

## Phases

| Phase                                     | Status | Started          | Ended            |
| ----------------------------------------- | ------ | ---------------- | ---------------- |
| 0 Plan skill                              | done   | 2027-01-01 21:30 | 2027-01-01 21:30 |
| A Contract, log, sync service             | done   | 2027-01-01 21:30 | 2027-01-01 21:52 |
| B Services                                | done   | 2027-01-01       | 2027-01-01 21:52 |
| C Inline wizard                           | done   | 2027-01-01       | 2027-01-01 21:52 |
| D Page, list, sync panel, route           | done   | 2027-01-01       | 2027-01-01 21:52 |
| E Accounts, footer, navigation, deletions | done   | 2027-01-01       | 2027-01-01 21:52 |
| F Docs                                    | done   | 2027-01-01       | 2027-01-01 21:52 |

| Step                                      | Agent             | Model/effort  | Wave | Write set                                                                                       | Reads                                     |
| ----------------------------------------- | ----------------- | ------------- | ---- | ----------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 0 Plan skill                              | main session      | –             | 0    | `claude-config/skills/plan-mode/SKILL.md`, then the copies                                      | `claude-config/README.md`                 |
| A Contract, log, sync service             | implementer       | sonnet/medium | 1    | shared contract; backend `bank-connections/`, `fints/`, route specs                             | `sync-service.ts`, `lib-fints-session.ts` |
| B Services: final state, `BankSyncs`      | implementer       | sonnet/medium | 2    | `bank-connections.service.ts`, `bank-syncs.service.ts`, fixture, specs                          | contract from A                           |
| C Inline wizard                           | implementer       | sonnet/medium | 2    | `setup-wizard/`                                                                                 | wizard spec                               |
| D Page, list, sync panel, route           | implementer       | sonnet/medium | 3    | new page files, `panels/sync-panel/`, `tan-challenge`, `app.routes.ts`, `docked-views.ts`, i18n | `features/accounts/`, B, C                |
| E Accounts, footer, navigation, deletions | implementer       | sonnet/medium | 4    | `features/accounts/`, `status-footer/`, `shell/`, `app.component.*`, `tan-card/`, i18n          | D                                         |
| F Docs                                    | implementer-light | haiku/low     | 4    | `docs/architecture.md`, ADR 0004                                                                | this plan                                 |

B to E were done by one agent (opus): the frontend only compiles, and its tests only run, with all of
them in place.

Still open: a sync with a real bank, which only the user can run.

## Verification

- **Backend specs**: message order for success, PIN rejected, bank refusal and TAN; a TAN or PIN
  echoed by the bank is redacted; polling does not repeat messages; no bank text in logs or
  `sync_runs`; a viewer gets 403; the final answer contains the last message.
- **Frontend specs**: PIN, each TAN kind, success, failure and busy in the panel; messages remain
  after the end; two connections syncing at once; a late poll answer after a TAN; link parameters
  with unsaved input; wizard completion, cancel and leaving the page; old Accounts layout.
- `pnpm format:fix`, `format:check`, `lint`, `test`, `build`, all without warnings.
- **Browser**, with `pnpm start:local` on http://localhost:4200: navigation order, docking,
  floating and resetting the Sync panel, below 1024 px, light and dark, keyboard only, English and
  German.
- **Real bank sync**: run by the user, since it needs their PIN and TAN. Check that the bank texts
  appear in the panel and not in the server log.
- Then commit and push to `main`, and watch CI (project rule).
