# Dockable desktop layout

Status: done (accepted by the user on 2026-12-25)

## Context

The user designed a new general layout for Malva: every page becomes a view with one fixed main
panel and side panels that can be docked, tabbed, split, floated, collapsed and maximised. The
[mockup "Malva: Dockbares Layout"](https://claude.ai/artifact/3CugBG6NsiBzRisV38JP2g) is the visual
reference, and all of today's functions are in it. It targets **desktop only**; a separate mobile
frontend comes later and is not part of this plan.

What stands in the way today:

- Overview, transactions and categories each load accounts, transactions and categories themselves
  (accounts loads its own part), so a panel shown in two views would have two copies of the data.
- Period, account filter and search live in the transactions page's store and end with the page.
- Editing happens in modal dialogs whose components read `DIALOG_DATA` and close a `DialogRef`.
- The TAN prompt belongs to the Accounts page: leaving the page closes it.

## Target

| View         | Main panel (fixed)                                 | Side panels and default place                                                          |
| ------------ | -------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Overview     | Total, income/expenses, top expense categories     | Accounts left, Transactions (recent) right, History bottom                             |
| Accounts     | Accounts grouped by bank connection, account types | Account details above Connection right; Transactions and History as tabs at the bottom |
| Transactions | Transactions table                                 | Accounts above Categories left (both filter), Edit transaction right, History bottom   |
| Categories   | Category tree table                                | Edit category right, below it Transactions and Tax sections as tabs                    |

Around the panels:

- **Rail** on the left: the four views, dark mode, user menu, settings.
- **One toolbar row** per view instead of the ribbon: title, period picker, search, category filter
  chip, "Export…", density, and a "Panels" menu (show/hide each side panel, reset layout).
- **Status footer**: number of transactions, income, expenses (without categories skipped in
  reports), and the bank status, which leads to an open TAN from every view.
- **Period picker**: previous/next, presets with their dates, "All dates", from/to (either may stay
  open), step unit, link to the presets. Same rules as `DateRangeFilterComponent` today.
- **Still modal**: export (list or by category, tax sections, preview) and the bank setup wizard.
- **TAN entry** is a non-modal card that is independent of the view.
- **Settings** stay a normal page and gain a "Layouts" tab with a reset per view.

## Decisions (accepted by the user on 2026-12-25)

1. **New dependency `dockview-angular` 8.11.1** (MIT, needs Angular ≥ 21.0.6; brings `dockview` and
   `dockview-core`, also MIT). Its core is about 97 kB gzipped and is loaded only with a docked view.
   Building docking on the CDK instead would mean writing drop zones, split trees and persistence
   ourselves.
2. **One date for the shared period: the booking date**, because it is the one that matters for tax
   (the user's criterion). Today transactions and exports filter by `booking_date`, while the
   overview sums by `value_date`, so the same month would show two totals. From now on every period,
   sum, history month and "recent" order uses `booking_date`; the value date stays a displayed column.
   - Income counts in the year it is received (§ 11 EStG). For transfers the BFH decided that this is
     the credit entry on the account, even when the value date is earlier (V R 12/22, 2023-08-17; a VAT
     case, applied here by analogy to income tax).
   - Expenses count when the bank receives the transfer order, if the account has cover, otherwise at
     the debit (H 11 EStH "Überweisung"). Malva does not know the order date; the booking date is the
     closest stored one.
   - Not solved by any date column, and not part of this plan: an order given just before the turn of
     the year and booked after it, and recurring payments within about ten days of it, which count in
     the year they belong to. Malva shows bank data and does not decide these cases.
   - Consequence: overview figures can shift slightly around a month's end, and the overview starts on
     the user's first preset instead of always showing the current month.
3. **The "By category" tab goes away.** The Categories panel (sums, filter) replaces it on screen;
   the by-category **export** stays with all its options. Lost: the expandable tree with
   transactions below each category. `/transactions/categories` redirects to `/transactions`.
4. **Layouts are saved in the browser** (`localStorage`), not in the user's database: an arrangement
   fits a screen, not a person. Consequence: another computer starts with the default.
5. **Below 1024 px there is no docking.** The view shows its main panel, and the "Panels" menu opens
   one side panel at a time over the full width, with a way back. The current top bar and drawer below
   768 px stay until the mobile frontend exists, so phones do not lose Malva in the meantime.

Not planned: opening panels in their own browser window. dockview supports it, but the mockup does
not use it, and it needs an extra page, copied styles and theme syncing.

## Architecture

**`FinanceStore`** (`core/finance/finance.store.ts`, root): the only place that loads accounts,
transactions and categories. Loaded on first use by a data view, not at startup, so setup and
settings do not fetch 10,000 rows. It keeps today's rules from `TransactionsStore`: edits mutate the
row in place and bump `revision` (replacing it would reset the table), and errors propagate. It
implements `CategoryEditSource`. A sync's `runEnded` reloads it; imports already do a full page load.

- Reload and save can overlap: an answer requested before a save must not overwrite the saved row.
  The store numbers its loads and discards a load that a save overtook, then loads again.
- A reload replaces row objects. Panels therefore hold a transaction **id**, never a row.

**`FilterStore`** (`core/finance/filter.store.ts`, root, session-only): `range`, excluded accounts,
search, category. The period applies in every view. Accounts, search and category apply to the
Transactions view; the overview's cockpit always covers all accounts.

**`SelectionStore`** (`core/finance/selection.store.ts`, root): the active transaction, account,
category and connection, plus the ticked transactions, all as ids. Ids that disappear after a reload
are dropped.

**Drafts.** An edit form in a panel outlives a click elsewhere, unlike in a modal dialog:

- One root `DraftGuard` holds the open drafts. Changing the active record while its form is dirty asks
  "Save, discard or keep editing"; leaving the page or closing the tab is guarded the same way.
- Drafts live in a store, not in the component, so moving, tabbing or closing a panel keeps them.
- Every save keeps sending `expected`; a `409` keeps the draft and offers to load the current values.
- **PIN fields are the exception**: never in a store, always only in the field, cleared on send.

**Docking** (`shared/docking/`, rules in the `angular-docking-layout` skill): `DockingHost` is the only
code touching `DockviewApi`; each view has a `*.layout.ts` with ids, title keys and its default
arrangement; `LayoutPersistenceService` saves under `malva.layout.<view>`; one theme class maps
`--dv-*` to Malva's tokens. Saved layouts contain ids and sizes only, never account or transaction
data. `DockingHost` renders the narrow mode of decision 5 without dockview.

**Without a mouse.** Dragging needs an alternative: each panel has a menu with "Move left / right /
bottom", "Float", "Maximise" and "Close". Splitters react to the arrow keys. Both are our own code, see phase A.

**Bundle.** The files `index.html` loads today add up to about 810 kB and the budget fails at 1 MB,
while `dockview.css` alone has 161 kB. Neither the library nor its stylesheet may end up in the initial
bundle; phase A settles how the stylesheet is loaded lazily.

## Phases

Each phase ends with a working app, all gates green, and is pushed to `main` on its own. No
half-docked view is visible in between: a view switches over in one phase.

Before phase A: `20261219-bank-connections-implementing.md` is still open, because the live test with
the second bank is missing. Phase F moves exactly that UI, so the test should be done before phase F. (2026-12-26: the user
chose to do it later.)

### Phase A — Spike: dockview 8.11 in Malva

- **Status:** done
- **Started:** 2026-12-25 13:52
- **Ended:** 2026-12-25 14:05

- The skill was checked against 8.3.1. Verify in a throwaway page: hidden header and lock of the main
  group, real size at `ready`, sizes after maximise and collapse, `fromJSON` with a broken layout,
  `setTitle`, keyboard operation, `dispose`.
- Put `<app-data-table>` (flat and tree) in a panel and drag, tab and float neighbours: scroll
  position, column widths, context menu and overlays must survive.
- Decide how the stylesheet is loaded (separate lazy style bundle, or only the structural rules).
- **Exit criterion:** if the main panel can be lost or the table loses its state, stop and come back
  to the user before anything is built on it.
- Result: ADR 0005 (dockable layout with dockview, desktop only), skill facts updated in
  `../claude-config` and copied. The spike page is not committed.

Findings (dockview 8.11.1, real `<app-data-table>`, 10,000 rows flat and a tree):

- **Exit criterion passed.** The main table kept scroll position, selection and column widths through
  docking, tabbing, floating, maximising and collapsing. The locked main group refuses drops in its
  centre and accepts them at its edges. Filter and row menus appear above floating panels.
- **dockview is open core.** Keyboard navigation and edge auto-hide belong to the paid
  `dockview-enterprise`. Phase D builds the panel menu and focusable splitters itself; dockview's own
  splitters cannot be focused.
- Side panels need `renderer: 'always'`, otherwise they lose their scroll position when moved.
- Maximising restores all sizes. Collapsing a side with stacked panels does not: the inner split is
  lost, and the freed space can go to another side panel instead of the main panel. The host records
  and re-applies the sizes.
- `removePanel` on the main panel is not blocked by the lock, so the host must refuse it.
- A panel component that throws while it is created leaves the layout half built.
- The stylesheet is built as a separate file (`"inject": false` in `angular.json`) and linked by the
  host on first use: 9 kB transferred. The initial bundle grows by 0.5 kB, 82 kB are loaded lazily.
- `ng build` did not exit after finishing while the test components had inline `styles`; with them
  removed it did. Panels use `styleUrl`, and phase D checks that the build ends.
- Not covered: popout windows (not planned) and touch.

### Phase B — Shared data, filters and drafts

- **Status:** done
- **Started:** 2026-12-25 14:10
- **Ended:** 2026-12-25 14:21

- `FinanceStore`, `FilterStore`, `SelectionStore`, `DraftGuard`; move overview, accounts, transactions
  and categories onto them and delete `TransactionsStore` and `CategoriesStore`.
- Pure helpers for the footer and history: totals of the filtered rows, sums per month. The overview
  aggregations take the shared range and `booking_date` (decision 2).
- Looks the same as before, except for decision 2. Specs: load once, reload after sync, the
  save/reload race, ids that disappear, dirty drafts.

Deviations and additions:

- `SelectionStore`, `DraftGuard` and the sums per month move to **phase E**, where their first users
  are. Until then they would be unused code.
- `TransactionsStore` stays, reduced to the table's columns and the row filter, which depend on the
  table component and therefore do not belong into `core/`.
- The period's whole state (preset, step unit) moved into `FilterStore`, so it survives leaving the
  page and follows a preset that is changed in the settings.
- Opening a page still fetches fresh data, now with the old data visible meanwhile. Loading only once
  would hide what an automatic sync adds.
- The overview shows the period's dates; the period itself is chosen on the transactions page until
  phase C brings the picker to every view.
- Done by the main session instead of agents: it had read all affected files already.

### Phase C — Frame: rail, toolbar, period picker, footer

- **Status:** done
- **Started:** 2026-12-25 14:25
- **Ended:** 2026-12-25 14:34

- Shell: rail at every width from 768 px; user menu as in the mockup; status footer.
- `ViewToolbarComponent` and `PeriodPickerComponent` (logic from `DateRangeFilterComponent`,
  `date-range.ts` unchanged). Transactions and categories use them; the table's tree buttons move to
  the toolbar. Then delete `shared/components/ribbon/`, which has no user left.
- The selection bar moves below the table.

Notes:

- The account filter stays in the toolbar until phase E moves it into a panel. The category filter chip
  comes with the category filter in phase E, the "Panels" menu with phase D.
- The density button opens a menu, because there are five densities; the mockup toggles two.
- The user menu lists themes and languages directly instead of in submenus, like the mockup.
- The footer links to the accounts page; phase F turns that into the TAN card.
- Checked in the browser with demo data: all pages, all six themes in light and dark (contrast
  measured), 1400, 1024, 780 and 375 px, and the period panel by keyboard. The footer's bank status
  is covered by specs only, because demo data has no bank connection.

### Phase D — Docking foundation

- **Status:** done
- **Started:** 2026-12-25 16:40
- **Ended:** 2026-12-25 16:58

- Install the dependency (exact version). `DockingHost`, `LayoutPersistenceService`, layout types,
  "Panels" menu, panel menu, collapse handles, maximise, reset, narrow mode.
- Theme class checked in all six themes, light and dark, and with reduced motion.
- Specs with a fake API and fake storage: default arrangement, corrupt or outdated layout, main panel
  missing or doubled, debounce, nothing saved while maximised or collapsed.

Notes:

- A view declares its panels as data (side, size, tab partner) instead of functions; one shared
  function builds the default and reopens a closed panel, so both always agree.
- `DockingController` holds the state and commands and is provided by the view, because the toolbar's
  "Panels" menu lies outside the host.
- Checked in the browser with a temporary view around the real transactions table: dragging, tabs,
  floating, hiding, maximising, reload, broken layouts, keyboard, narrow window, missing stylesheet, all
  themes in light and dark. Found and handled that way: dockview loses the gaps between groups on
  every restore (the sides shrank by 1–2 px each time), and the main panel lost its scroll position when
  the grid around it changed.
- Fixed on the way: in the Malva theme, table rows shone through the sticky table header.
- Not checked: touch, and a screen reader.

### Phase E — Transactions view

- **Status:** done
- **Started:** 2026-12-25 17:20
- **Ended:** 2026-12-25 17:48

- `SelectionStore`, `DraftGuard` and the sums per month (moved here from phase B).
- Panels: accounts filter, category filter with sums, edit transaction (also "Edit transactions" for
  several ticked rows), history chart (12 months or the range, months in the period highlighted; load
  the `dataviz` skill first).
- `<app-data-table>` gets a switchable "active row" next to its checkboxes: a click or Enter activates
  a row, Ctrl/Shift-click keep ticking.
- The edit and assign dialogs become the panel. The row menu's Edit and Assign show that panel; View
  and Create category stay.
- Remove the by-category tab, add the redirect, keep `buildCategoryReport` for the export, and let the
  export dialog choose between list and by category. Update the `transactions-table` skill.

Notes:

- The toolbar shows a chip while accounts are excluded or a category is chosen, because the panel that
  set the filter may be closed. The accounts panel has an "All accounts" checkbox.
- The panel picks the category in the searchable tree the assign dialog had, not in a plain list.
- Unsaved input survives closing the panel and a reload of the data; the save still sends the values the
  edit started from. "Edit" or "Assign" on a single row drops the ticks.
- The sums in the categories panel follow period and accounts, not the search; the history follows
  accounts and category. Both leave the chosen category visible even when reports skip it.
- The navigation rail is 4 px wider, so that "Transactions" fits on one line (not in Telex).
- Checked in the browser with demo data: filters, editing, conflict, assigning several, export, leaving
  with unsaved input, keyboard, language switch, narrow window, themes with measured contrast.
- Not checked: touch, and a screen reader.

### Phase F — Overview and accounts

- **Status:** done
- **Started:** 2026-12-26 20:25
- **Ended:** 2026-12-26 20:37

- Overview: cockpit, accounts, recent transactions, history.
- Accounts: grouped main panel; account details; connection panel from `ConnectionSettingsComponent`
  (interval, PIN, last runs, removal with confirmation). The wizard stays a dialog.
- TAN card in the shell, driven by `BankConnectionsService`: opens once per run from any view, closes
  with the run, lists several waiting connections one after the other. PIN, TAN and photoTAN rules
  stay as they are; no new route, nothing stored, nothing logged.

Notes:

- The user decided to start before the live test with the second bank, which comes later. The backend and
  the API are unchanged.
- The overview's accounts panel has no checkboxes: they would change the history but not the figures in
  the middle. An account leads to its details instead.
- In the accounts view, recent transactions and history are about the chosen account.
- Interval and TAN method keep their Save button (the mockup saves at once), because a save compares with
  the values the edit started from.
- The connection's "⋮" menu became the "Connection" button; removal is at the end of that panel.
- The footer opens the TAN card, also for a paused connection: that starts a sync, which asks for the TAN.
- Closing the card does not end the run. The PIN and TAN fields exist only in the card.
- Checked in the browser with demo data and an invented bank in front of it (photoTAN, app approval,
  expired TAN, rejected PIN, two waiting connections): changing the page with an open card, unsaved
  settings, PIN, removal, keyboard focus, narrow window, themes with measured contrast.
- Not checked: a real bank, the wizard's end to end run, touch, and a screen reader.

### Phase G — Categories view

- **Status:** done
- **Started:** 2026-12-26 20:46
- **Ended:** 2026-12-26 20:54

- Category form out of `CategoryEditDialogComponent`, used by the panel and by "Create category"; the
  matching preview becomes the Transactions panel while a draft is open.
- Tax sections panel out of `TaxSectionDialogComponent`; its own "unsaved changes" question moves to
  `DraftGuard`.

Notes:

- The table shows the number and the sum of the period's transactions, like the mockup; before, the period
  had no effect on this page. Every column it had is still there.
- The Transactions panel switches between the category's transactions and those its pattern matches, so
  that the matches can be seen without changing anything.
- Leaving a tax section asks only about that section, not about an unsaved category next to it.
- A tax section renamed while a category with it is being edited no longer leads to a conflict.
- "Create category" on the transactions page stays a dialog, made of the same form and matches.
- The toolbar's "Tax sections…" button is gone; the panel has a tab and is in the Panels menu.
- Fixed on the way: in trees the zebra stripe hid the active row's background; red amounts on the active
  row were too faint in two dark themes.
- Checked in the browser with demo data: editing, saving, unsaved questions, matches, parent picker, tax
  sections, creating from a transaction, keyboard, narrow window, themes with measured contrast.
- Not checked: touch, and a screen reader.

### Phase H — Settings, docs, final check

- **Status:** done
- **Started:** 2026-12-26 23:38
- **Ended:** 2026-12-26 23:43

- Settings tab "Layouts"; delete unused dialogs, styles and i18n keys.
- `docs/architecture.md`: shell, transactions, categories, overview, settings; the ribbon section is
  replaced by docking and shared stores. README screenshots if there are any.
- Browser check with `pnpm start:local` and demo data: every row of the mockup's functions, all six
  themes in light and dark, German and English, 1024 px to a wide screen, narrow mode, keyboard only,
  reload with a saved, a broken and an old layout.

Notes:

- The tab shows for each view whether this browser has a saved arrangement, and resets it. It follows
  changes made in another window.
- Removed what nothing used any more: five translations, the setup page's step list styles, two form
  classes and `.view-body--fill`. The README has no screenshots.
- Text contrast was measured on all five pages in the six themes, light and dark. Fixed on the way: table
  headers in Private light, tax codes in Vault light and Telex light.
- Checked in the browser with demo data: the tab by mouse and keyboard, saved, broken and old layouts,
  German and English, 700 to 2560 px. The functions of each view were checked in phases E to G and not
  all repeated here.
- Not checked: touch, a screen reader, and a real bank in the new accounts view. The latter is part of
  the user's test for `20261219-bank-connections-implementing.md`.

## Execution table

| Step                                    | Agent             | Model/effort  | Wave | Write set                                                                     | Reads                                             |
| --------------------------------------- | ----------------- | ------------- | ---- | ----------------------------------------------------------------------------- | ------------------------------------------------- |
| A Spike, ADR 0005, skill facts          | main session      | —             | 1    | `docs/adr/0005-*`, `../claude-config/skills/angular-docking-layout/`          | dockview typings, docking skill                   |
| B1 Stores                               | implementer       | opus/medium   | 2    | `core/finance/*`                                                              | `transactions.store.ts`, `categories.store.ts`    |
| B2 Aggregations                         | implementer-light | haiku/low     | 2    | `overview-aggregations.ts`, `core/utils/monthly-totals.ts` (+specs)           | `date-range.ts`                                   |
| B3 Transactions and export on stores    | implementer       | sonnet/medium | 3    | `features/transactions/*`                                                     | B1                                                |
| B4 Other pages on stores                | implementer       | sonnet/medium | 3    | `features/{overview,accounts,categories}/*`                                   | B1, B2                                            |
| C1 Rail, footer                         | implementer       | sonnet/medium | 4    | `core/components/{shell,user-menu,status-footer}/*`                           | mockup, B1                                        |
| C2 Toolbar, period picker               | implementer       | sonnet/medium | 4    | `shared/components/{view-toolbar,period-picker}/*`                            | mockup, `date-range-filter/*`                     |
| C3 Pages onto the toolbar, drop ribbon  | implementer-light | haiku/low     | 5    | transactions and categories shells, `shared/components/{ribbon,data-table}/*` | C2                                                |
| D1 Host, persistence, narrow mode       | implementer       | opus/medium   | 6    | `shared/docking/*`, frontend `package.json`, `angular.json`                   | docking skill, A                                  |
| D2 Docking theme                        | implementer       | sonnet/medium | 6    | `styles/_docking.scss`                                                        | `references/theme-variables.md`, `_primeng-table` |
| E1 Active row in the table              | implementer       | sonnet/medium | 7    | `shared/components/data-table/*`                                              | `transactions-table` skill                        |
| E2 Filter and edit panels               | implementer       | sonnet/medium | 7    | `features/panels/{accounts-filter,category-filter,transaction-edit}/*`        | edit and assign dialogs, B1                       |
| E3 History chart                        | implementer       | sonnet/medium | 7    | `features/panels/history/*`                                                   | B2, mockup                                        |
| E4 View, redirect, export choice        | implementer       | sonnet/medium | 8    | `features/transactions/*`, `transactions-table` skill                         | E1–E3, D1                                         |
| F1 Overview and transactions list panel | implementer       | sonnet/medium | 9    | `features/overview/*`, `features/panels/transactions/*`                       | D1, E3                                            |
| F2 TAN card                             | implementer       | opus/medium   | 9    | `features/bank-connections/tan-card/*`, shell template                        | `tan-dialog/*`, `bank-connections.service.ts`     |
| F3 Accounts view and its panels         | implementer       | sonnet/medium | 10   | `features/accounts/*`, `bank-connections/connection-settings/*`               | F1, F2                                            |
| G1 Category form and panel              | implementer       | sonnet/medium | 11   | `features/categories/edit-dialog/*`                                           | B1, F1                                            |
| G2 Tax sections panel                   | implementer       | sonnet/medium | 11   | `features/categories/tax-section-dialog/*`                                    | B1                                                |
| G3 Categories view                      | implementer-light | haiku/low     | 12   | `categories.component.*`, `categories.layout.ts`                              | E4 as the pattern                                 |
| H1 Settings tab                         | implementer-light | haiku/low     | 13   | `features/settings/*`                                                         | `settings-tabs.ts`, D1                            |
| H2 Docs                                 | implementer-light | haiku/low     | 13   | `docs/architecture.md`                                                        | this plan                                         |
| H3 Final check                          | main session      | —             | 14   | —                                                                             | mockup                                            |

- Opus is used for B1 (save/reload races, drafts), D1 (dockview's size and restore behaviour) and F2
  (sync state across views); everything else starts on the cheaper tier.
- `en.json` and `de.json` are shared by all steps: agents report their keys, the main session adds them.
- UI steps invoke `frontend-design:frontend-design` first. The main session reviews each wave, runs
  `format:fix`, `format:check`, `lint`, `typecheck`, `test` and `build` once per phase, checks the
  phase in the browser, then commits and pushes.

## Risks

- **dockview differs from the skill's facts** → phase A comes first and has an exit criterion.
- **Lost edits**, now that forms are no longer modal → `DraftGuard`, drafts outside the components.
- **A saved layout hides something important** → main panel is locked, "Panels" menu, reset, and a
  broken layout falls back to the default.
- **Slower tables**: several panels recompute from about 10,000 rows → shared `computed` signals in the
  stores instead of one calculation per panel; measured in phase E with the demo data.
- **Bank UI regression** in phase F → specs of settings, wizard and TAN dialog are carried over, and
  the user runs a real sync with a TAN before the phase counts as done.
