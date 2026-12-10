# 0001. PrimeNG 21 as the table library

## Status

Accepted

## Context

Malva shows its data in tables: transactions, categories as a tree, tax sections and tags, and
pickers in dialogs. The first table was built on ag-Grid Community. ag-Grid Community cannot
render tree data, and tree data is what the categories page and the by-category report need;
ag-Grid's tree data is an Enterprise feature under a paid licence the project does not have.

Malva is licensed AGPL-3.0-only and self-hosted by individuals, so every dependency must be
usable without a commercial licence or a company profile.

## Decision Drivers

1. Licence: free to use and compatible with AGPL-3.0-only, for every person who runs Malva.
2. Tree data (`p-treetable`) alongside flat tables, with one shared column model.
3. Sorting, filtering, column resize and reorder without a paid tier.
4. Follows Malva's themes through its own design tokens (no Angular Material).
5. Previously ag-Grid Community: walked back from on 2026-09-27 because it has no tree data.

## Considered Options

- **ag-Grid Community** — previously used; no tree data. ag-Grid Enterprise would add it, but it
  is commercially licensed.
- **ag-Grid Community and PrimeNG side by side** — two table libraries, two theming bridges and
  two APIs for the same job.
- **PrimeNG 21** (`p-table`, `p-treetable`) — MIT-licensed, pairs with Angular 21, has tree
  tables.
- **PrimeNG 22** — peers Angular 22 and moved to the commercial PrimeUI model, whose free
  Community tier requires a small-company profile Malva cannot assume of its users.

## Decision

Use **PrimeNG 21** as the only table library, wrapped by the generic `<app-data-table>`
component, because it is MIT-licensed and covers flat and tree tables.

- ag-Grid is removed entirely and is not reintroduced.
- Feature templates never use `<p-table>` directly; new table features go into
  `<app-data-table>` (`packages/frontend/src/app/shared/components/data-table/`), switchable,
  with replaceable default lambdas.
- Theming goes through the CSS bridge in `packages/frontend/src/styles/_primeng-table.scss`.
- A move to PrimeNG 22 is a licensing decision that must be raised with the maintainer, never
  done as a routine version bump.

## Consequences

- **Positive:** one table API for flat and tree data; no licence cost or terms for users; one
  place (`<app-data-table>`) to add table features.
- **Negative:** Malva stays on Angular 21 for as long as it stays on PrimeNG 21; an Angular 22
  upgrade forces the licensing question. Some ag-Grid conveniences (e.g. `autoSizeStrategy`) had
  to be rebuilt in the wrapper.
- **Neutral:** the wrapper keeps an ag-Grid-shaped API (column-owned lambdas such as
  `valueGetter`, `comparator`), which eased the migration.

## Related

- `docs/plans/20260927-primeng-transactions-table-done.md`
- `docs/plans/20260928-generic-table-component-done.md`
- `docs/architecture.md#packages`
- `angular-primeng-table` skill
