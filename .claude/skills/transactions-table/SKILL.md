---
name: transactions-table
description: Rules for the transactions table, its panels and the by-category export across backend, shared contract and frontend views. Use BEFORE adding, changing or removing anything about transaction columns, the `/api/transactions` route or repository, `TransactionRow`, or sorting/filtering/paging. Columns are served and displayed exactly as stored; the backend never modifies them; sorting, filtering and paging are client-side PrimeNG `p-table` features. Assigning a transaction to a category by pattern (filter, sums, history, export) is the one documented exception.
---

# Transactions table

The transactions table shows the `transactions` rows from Malva's own PostgreSQL database. The data is imported from
banks (Hibiscus import comes later), and **what a column contains differs by account and over
time** (SEPA `EREF+/KREF+/SVWZ+` markers on one bank, structured purpose lines on another, varying
formats by import source and period). Interpreting the values
would only be right for some rows, so this app does not interpret them.

Files: `packages/backend/src/repositories/transaction.ts`, `packages/backend/src/routes/transactions.ts`,
`packages/shared/src/contracts/transactions.d.ts` (`TransactionRow`),
`packages/frontend/src/app/features/transactions/` (view, layout, store, routes, `list/` with the table,
`transaction-menu.ts`, `category-field/`, `export/`) and `packages/frontend/src/app/features/panels/`
(accounts, categories, transaction and history panel).

## 1. Columns are served exactly as stored (backend)

- Return every selected column **under its DB name with its DB value**: `account_id`,
  `counterparty_name`, `purpose`, … — no camelCase renaming, no mapping function between row and
  response.
- The response is **columnar** (`TransactionsResponse`): `columns` lists the DB column names once,
  `rows` holds each row as its values in that order. `TRANSACTION_COLUMNS` in `transaction.ts` is both
  the `SELECT` list and `columns`; the query uses `Db.queryArrays` (see `src/db/database.ts`), so the driver's arrays go
  out untouched. `ApiService.getTransactions()` is the only place that turns them back into
  `TransactionRow` objects — the table and its specs only ever see plain rows.
- **Never** derive, merge, split, parse, trim, normalise, default or fix a column value
  (no "combine multiple purpose fields", no "fall back to X when Y is
  NULL", no repairing broken text). If a value looks wrong, it is shown wrong.
- `TransactionRow` (shared package) mirrors the selected columns one-to-one and is declared once;
  `TransactionColumn`/`TransactionValue`/`TransactionsResponse` are derived from it, and the
  backend and frontend import the same types. Never re-declare it, never add a second "view model" type for the API.
- The writes to `transactions` are `PATCH /api/transactions/:id` (see the write scope in
  `docs/architecture.md`), which writes `comment` and `category_id` (`TransactionEditableFields`),
  and `POST /api/transactions/assign-category` (bulk category assignment; single-row Assign uses it
  with one item), which writes only `category_id` and only compares `comment`. Each row is one
  atomic `UPDATE … WHERE comment IS NOT DISTINCT FROM expected AND category_id IS NOT DISTINCT FROM expected`. The bulk route runs all
  rows in one DB transaction in ascending id order: any row not matching rolls back the whole batch
  (`409` with `conflictIds`, nothing saved). A stale save (the row no longer holds the values the edit
  started from, e.g. changed in another tab or by another user) answers `409`; it is never overwritten.
  Every other column, bank-imported fields above all, is never written by the API. The CAMT
  statement import (`packages/backend/src/statements/`) only inserts new rows and replaces
  `pending` rows; it never changes a stored booked row. `bank_reference` is served, not displayed.

## 2. Columns are displayed exactly as stored (frontend)

- Show the value as it is in the DB. Presentation only: the empty-value dash, ISO date part,
  number formatting for `amount`/`balance`. No content interpretation, no parsing of `purpose` text,
  no picking "the best" of several columns for one cell.
- Only ids are resolved to what they identify: `account_id` → the account's own columns, added as
  four plain columns (`holder_name`, `bic`, `account_number`, `label`) looked up from
  `GET /api/accounts` by `account_id`;
  The `account_id` itself is not shown. `category_id` → the **stored** category's path from its root
  (`Living / Food / Supermarket`, names joined by `CATEGORY_PATH_SEPARATOR` in
  `core/utils/category-path.ts`), looked up from `GET /api/categories` by `category_id` and the
  `parent_id` chain (one column; the id itself is not shown). This is not the
  pattern-matched category of §2.5 — a transaction without a stored id shows the dash.
- Show every **meaningful** column (filled on real data, not an empty legacy column); omit
  never-filled ones (`counterparty_name2`), plus `id`. `comment` and `pending` are shown as stored
  (`pending` as a yes/no value, not the raw boolean). Four columns are served for category matching but not
  displayed: `purpose_code`, `mandate_id`, `creditor_id`, `customer_reference` (almost always
  `NONREF`).
- Header labels come from the translations (`en.json` and `de.json`), never from field names.
  Labels must stay true to the raw column.
- The row context menu (`TransactionMenu`) has "View", a details dialog with every displayed column (same
  display rules; the matching-only fields stay hidden), "Edit" and "Assign", which show the transaction
  panel (`TransactionEditor.open(id, 'comment' | 'category')`), and "Create category", which opens the
  category dialog prefilled from the transaction (`categoryDraftFrom`). There is no edit or assign dialog.
- A click or Enter makes a row the **active** one (`rowActivation`, `SelectionStore.transactionId`), shown in
  the transaction panel. Its checkbox **ticks** it (`SelectionStore.tickedIds`). Never mix the two.
- The panel edits `comment` and the category of the active transaction and saves through
  `FinanceStore.saveTransaction(id, { expected, next })`, where `expected` are the values the edit **started
  from**, never the row's current ones. Unsaved input is a draft registered with `DraftGuard`; nothing may
  replace it without `mayLeave()`.
- While several rows are ticked, the panel assigns one category to all of them in one request
  (`FinanceStore.assignCategory`) and clears the ticks after the save. Right-clicking a ticked row then
  offers only Assign; right-clicking outside the selection gives the single-row menu. Never assign or edit
  a row that is not selected and visible.

## 2.5. Category assignment (documented exception)

The category filter, the sums in the categories panel, the history chart and the export by category use the
Hibiscus assignment rule: stored `category_id` wins; when NULL or unknown, the
first matching category by `ORDER BY COALESCE(number,''), name` is assigned. A category matches
when its `kind` (expense/income/all) and account scope fit, and its pattern (if set) matches the transaction's searchable
fields. The searchable fields are (in order): `purpose` (with newlines removed), `counterparty_name`, `counterparty_name2`,
`counterparty_account`, `comment`, `booking_text`, `purpose_code`, `end_to_end_id`, `mandate_id`, `creditor_id`, `customer_reference`.
Account scope: `account_id` matches `category.account_id` when set; `account.category` matches `category.account_category` when set;
`skip_in_reports` excludes the category.
This is a deliberate interpretation of stored values, and **the only one** allowed in the
transactions views (see §1). It is scoped strictly to grouping and filtering: displayed values stay
raw, and no value is modified by the assignment. The transaction panel also names the matched category
of a transaction without a stored one, always marked as automatic and never saved; the table's column
keeps showing the stored category only. The `assignCategories()` function
(`core/utils/category-matching.ts`) implements the rule exactly, including Hibiscus's comma-split
non-regex patterns and full-match regex (`Java matches()`, emulated with `^(?:pattern)$`). Invalid
regex patterns are reported as a visible warning, never silently ignored.

## 3. Sorting, filtering, paging: PrimeNG's `p-table`, not the backend

- Use `p-table`'s own features (column sort, column filters, the global filter, pagination), all
  client-side. The backend route does not sort, filter or page for the table's sake, and gains no
  `limit`/`offset`, filter or sort parameters on `GET /api/transactions`. The frontend does not
  re-implement any of this with hand-rolled state.
- **Period, accounts, category and search** are the external filter: `<app-period-picker>`, the search
  field and the accounts and categories panels set the shared `FilterStore` (`range`,
  `excludedAccountIds`, `category`, search). `TransactionsStore.rowFilter` combines them and is the table's
  `externalFilter`, filtering client-side. All of them last for the session only. The account filter is the
  set of excluded ids, so every account, including late-loading ones, starts included. A category includes
  its subcategories; `'none'` means transactions without one. A filter whose panel may be closed needs a
  chip in the toolbar.
- The selection is pruned to the rows passing these filters, and a bulk action only touches selected,
  visible rows. The header checkbox selects all rows passing the filters (all pages), not only the
  current page.
- Before writing any table code, follow the `angular-primeng-table` skill. Use `<app-data-table>`
  in `list/transactions-list.component.html` — it wraps PrimeNG's `p-table` with column-owned lambdas and
  raw rows. It follows the active theme through the CSS bridge in `src/styles/_primeng-table.scss`.
- The backend returns all rows, `ORDER BY id` only for a deterministic response; that is transport,
  not table behaviour. The table loads every row in one request (about 10,000 rows) and does all
  sorting/filtering/paging on that in-memory set.
- **Lookups are `valueGetter`s in column definitions, evaluated live; rows stay raw.** The four
  account columns use `valueGetter` lambdas to resolve `account_id` from the raw row. No `TransactionViewRow` — column definitions compute values live,
  and PrimeNG's sort, filters and search call the lambdas directly. This does **not** license
  reinterpreting a DB value: a `valueGetter` may only resolve ids and must never reinterpret stored
  values. §1/§2 still bind — lookups stay confined to the columns that need them.
- Per-column filters come from each column's `filter` type (`'text'`, `'numeric'`, `'date'` or
  `false`); `<app-data-table>` renders them as `<p-columnFilter … display="row" filterOn="input">`.
  `filterOn="input"` is required — v21 defaults to `'enter'`, which would silently drop the
  as-you-type behaviour the old floating filters had.
- **The date-filter trap is handled by the component's default `filterValueGetter` for
  `filter: 'date'`.** Date columns specify `filter: 'date'` in their `DataTableColDef`; the
  component's default `filterValueGetter` (in `data-table.defaults.ts`) calls `parseIsoDate` on the
  ISO string and returns a `Date` object to PrimeNG's date filter through the proxy. The visible
  cell and sort still show/use the raw ISO string (lexicographic order is already chronological).
- `globalFilterFields` is computed by `<app-data-table>` from the column definitions
  (one function per column with a `getQuickFilterText` lambda). Maintain the columns, and search
  updates automatically.
- To change a row in place, mutate the raw row and call `dataTable().refresh()`. In the transactions
  store, `saveTransaction` is the one place that does this, and only after a confirmed save; it
  bumps `revision`, so `filteredTransactions` and `categoryAssignment` recompute. Never replace
  the row object or the `value` array: PrimeNG resets the page to 1 whenever the bound array's
  identity changes while a filter is active, and `filteredValue` holds the same (cached proxy)
  references, so a replaced object would stay rendered stale.
- **No ag-Grid Enterprise licence** is why this table is on PrimeNG at all: ag-Grid Community
  cannot do tree data and the Enterprise tier is a paid licence this project does not have. PrimeNG
  21 replaced it. **Stay on PrimeNG 21** — it is MIT-licensed; PrimeNG 22 moved to the commercial
  PrimeUI model, so bumping past 21 is a licensing decision, not a routine version bump.
- **Column sizing** is available through the `options.autoSizeStrategy` (mirrors ag-Grid's): `fitGridWidth`
  (fills the container), `fitProvidedWidth` (fixed width), `fitCellContents` (cells are single-line,
  table scrolls). Sizing is done in pure CSS, not by measuring in JS. The transactions table uses
  `fitCellContents` with an 82rem floor.

## 3.5. Export (`features/transactions/export/`)

- The export writes **what passes the view's filters**. The dialog offers two contents, each an
  `ExportSource` (`export-source.ts`) with its own remembered options: the list exports
  `DataTableComponent.exportSnapshot()` (visible columns in the user's order, rows after every filter, in
  display order); `CategoryExportSource` builds the report by category from
  `store.filteredTransactions()` through `buildCategoryReport` and `buildCategoryExport`, with the table's
  own helpers (`toTreeNodes`, `sortTreeNodes` with `compareReportRows`, `computeTreeAggregates`). Never
  re-derive a column value, a sum or an order for the export.
- Sources produce a format-neutral `ExportDocument`; the writers (`toCsv`, `toJson`, `toPdf`) only
  format it. `jspdf`/`jspdf-autotable` are loaded only through `import()` inside `toPdf`.
- A new transaction column shows up in the list export automatically. An amount column must be
  added to `AMOUNT_COLUMNS` in `list-export.ts` so it is exported as a number.

## 4. Adding or removing a column

1. `TransactionRow` in `packages/shared/src/contracts/transactions.d.ts` (DB name and nullability
   as in the table).
2. `TRANSACTION_COLUMNS` in `transaction.ts` — it is the `SELECT` list and the response's `columns`
   (no mapping — rows are returned as the driver delivers them).
3. One `DataTableColDef<TransactionRow>` entry in `transactions.store.ts` (the `transactionColumns`
   field), at its display position. If it is a lookup (account), use a `valueGetter` lambda; if it
   needs special formatting or rendering, add a `valueFormatter` and/or a `cellRenderer` name with
   a matching `appDataTableCell` template — only if the default dash text isn't enough. The header
   translation key in **both** `en.json` and `de.json`. An amount column also goes into
   `AMOUNT_COLUMNS` in `export/list-export.ts`.
4. `testing/transaction-fixture.ts` (`transaction()`; `transactionsResponse()` derives its columns
   from it) and the specs that count columns/headers.
5. `docs/architecture.md` if the contract or behaviour described there changes.
6. Run `pnpm format:fix`, `pnpm format:check`, `pnpm lint`, `pnpm test`, `pnpm build`.
