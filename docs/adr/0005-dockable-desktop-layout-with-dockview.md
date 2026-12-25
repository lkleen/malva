# 0005. Dockable desktop layout with dockview

## Status

Accepted

## Context

Malva's pages are getting a layout with one fixed main panel and side panels that the user can dock,
tab, split, float, collapse and maximise. Neither the Angular CDK nor PrimeNG 21 has this: both offer
drag and drop or splitters, but no drop zones, tab groups, floating groups or a layout that can be
saved and restored.

Malva is AGPL-3.0-only and self-hosted by individuals, so a dependency must be usable without a
commercial licence. A separate mobile frontend is planned.

## Decision Drivers

1. Licence compatible with AGPL-3.0-only, without a fee or licence key.
2. The transactions table (about 10,000 rows) keeps its page, scroll position and selection while
   panels around it move.
3. Layouts can be saved and restored, and a broken one can be rejected.
4. Follows Malva's six themes through its own design tokens.
5. No growth of the initial bundle, which is close to its limit.

## Considered Options

- **`dockview-angular`** — MIT, official Angular binding, serialisable layouts, themed through CSS
  variables.
- **Building it on the CDK** — no dependency, but drop zones, split trees, floating groups and
  persistence would be ours to write and maintain.
- **Fixed, collapsible side panels** — simplest, but the user cannot rearrange anything, which is the
  point of the redesign.

## Decision

Use **`dockview-angular` 8.11** for docked views on desktop, wrapped by one shared `DockingHost` that
is the only code touching its API.

- **Only the free packages.** dockview is open core: `dockview-enterprise` has its own licence and is
  not added. That rules out the options `keyboardNavigation`, `autoHideEdgeGroups`,
  `dockToEdgeGroups`, `dndCompass`, `smartGuides`, `layoutHistory`, `pinnedTabs` and the extended
  `overflow` modes. Malva builds its own keyboard access: a panel menu and focusable splitters.
- **Desktop only.** Below 1024 px a view shows one panel at a time, without dockview.
- **Layouts are saved in the browser**, per view. They hold panel ids and sizes, never financial data.
- **Loaded lazily**, the library with the first docked view and its stylesheet as a separate file.

A trial with Malva's real table component on 2026-12-25 confirmed the drivers: the main table kept
scroll position, selection and column widths through docking, tabbing, floating, maximising and
collapsing; the initial bundle grew by 0.5 kB, with about 82 kB (transferred) loaded lazily plus 9 kB of
styles; unknown panels and broken layouts are rejected with an error that leaves an empty layout.

## Consequences

- **Positive:** the arrangement is the user's; all docking behaviour sits behind one component.
- **Negative:** a further UI dependency whose useful features may move into the paid part; upgrades
  must be checked against the `angular-docking-layout` skill. Keyboard access is our own work.
- **Neutral:** settings, setup, export and the bank setup wizard stay ordinary pages and dialogs.

## Related

- `docs/plans/20261225-docking-layout-implementing.md`
- `docs/adr/0001-primeng-21-table-library.md`
- `angular-docking-layout` skill
