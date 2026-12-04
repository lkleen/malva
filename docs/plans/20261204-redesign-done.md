# Redesign — Malva identity and app shell (roadmap step 2)

- **Status:** done
- **Branch:** `redesign`

## Goal

Give Malva its own look and a proper app shell, without changing what the features do.

Decided with the user (2026-12-04):

- **Scope: identity + layout.** New Malva visual identity (palette, type, logo) and a new app shell
  (side navigation, an overview home, a responsive header). Feature pages keep their behaviour and
  are restyled to the new shell; no feature is reworked.
- **Themes: Malva + keep the rest.** A new `malva` identity becomes the default for new visitors.
  `default`, `greenbar`, `vault`, `private` and `telex` stay selectable and keep working in the new
  shell. Every identity keeps both light and dark.
- **Direction: calm mauve, airy.** Mallow-mauve accent on warm neutrals, generous whitespace, soft
  cards; tables stay dense but quieter. Humanist sans, tabular figures for every amount.
- **Bugs folded in.** The header collapses below ~640 px (brand, demo badge and nav wrap, the
  icons overlap the nav). The new shell replaces that header.

## Out of scope

- No backend, route-contract or database change. The overview is computed client-side from the
  existing `GET /api/accounts`, `/api/transactions` and `/api/categories` (the transactions table
  rules — columns served as stored, no backend modification — stay untouched). Schema work is
  step 3.
- No change to table behaviour (sorting, filtering, paging, grouping, column state).
- No new runtime dependency besides self-hosted font packages (Phase B).
- No PrimeNG upgrade (stays on 21).

## Current state (surveyed 2026-12-04, demo data, 1280 px and ~640 px)

- `app.component.html`: `<app-header />`, `<app-sync-banner />`, `<main class="app-main">`.
  `.app-main` is centred at `--layout-max-width: 1120px`, full width for transactions/categories.
- Header (`core/components/header`): brand text, demo badge, three text links (Accounts,
  Transactions, Categories), dark-mode toggle and user menu (theme picker, settings, sign-out).
  No breakpoints: at ~640 px the brand block wraps and the icons overlap the nav.
- Landing route is `/:locale/accounts`: a plain list of account cards (label, IBAN, balance).
- Themes: five identities in `core/models/theme.model.ts`, mirrored by hand in the inline script
  of `index.html`; fallback identity `default` in `core/utils/theme-resolution.ts` and the inline
  script. Tokens in `styles/tokens.scss` (+ `_theme-*.scss`), PrimeNG table bridged in
  `styles/_primeng-table.scss`.
- Fonts: one Google Fonts `<link>` in `index.html` (Public Sans, IBM Plex Mono, Inter,
  Source Serif 4, JetBrains Mono), loaded for every visitor regardless of theme.

## Design decisions

- **Theme id.** The new identity is `malva`. The old `default` keeps its id (stored preferences in
  `bm-theme` stay valid) but its label becomes "Classic" / "Klassisch". The fallback identity in
  `theme-resolution.ts` and the inline script becomes `malva`; a stored choice still wins.
- **Palette (starting point, refined in Phase A with contrast checks).** Light: accent `#8E5B8C`,
  ground `#FAF8F6`, card `#FFFFFF`, text `#2B2530`, muted `#6B6170`. Dark: ground `#18151A`,
  card `#221E24`, accent lightened until it meets 4.5:1 on card. All pairs WCAG 2.1 AA
  (≥ 4.5:1 text, ≥ 3:1 UI boundaries and large text). Danger stays a red distinct from the
  accent; positive amounts get `--color-positive` (green that is not confused with the accent).
- **Type.** Inter for body and display, `font-variant-numeric: tabular-nums` on every amount (one
  shared rule, not per component). JetBrains Mono stays the mono face.
- **Logo.** A simple five-petal mallow mark as inline SVG using `currentColor` + `--color-accent`,
  plus the "Malva" wordmark; also the favicon (SVG + PNG fallback). Original artwork, no third-party
  assets.
- **Shell.** Left side navigation ≥ 1024 px (expanded, 240 px), icon rail 768–1023 px, and below
  768 px a top bar with brand + menu button opening the navigation as a CDK overlay drawer (focus
  trap, Escape closes, focus returns to the button). Width is container-driven via the project's
  compact-signal ResizeObserver pattern (`frontend` skill), not media queries in components.
  Nav items: Overview, Accounts, Transactions, Categories, Settings. The demo badge, dark-mode
  toggle and user menu move to the shell (sidebar footer / top bar). The sync banner stays above
  the main content.
- **Overview (new landing route `/:locale/overview`).** Bare-locale and `''` redirects go to
  `overview` instead of `accounts`. Sections: total balance per currency across accounts;
  account balance cards (link to the transactions list filtered to that account if the existing
  account filter supports it, else to Accounts); this month's income and expenses; top five
  expense categories this month (category assignment through the existing
  `core/utils/category-matching.ts`, never a second implementation); the ten most recent
  transactions. Loading, empty and error states for each section. Every label via i18n keys in
  `en.json` and `de.json`.
- **Data loading.** The overview loads accounts, transactions and categories itself through
  `ApiService`, like `transactions.store.ts` and `categories.store.ts` already do. No shared cache:
  both stores mutate their copies (edits, category assignment), so a shared source would need
  cross-store invalidation, which is out of scope for a redesign (decided at execution start).
- **Other themes.** Each keeps its tokens; Phase E only adds shell-specific overrides where a theme
  needs them (e.g. `telex` uppercase headings in the nav). No theme is redesigned.

## Phases

### Phase A — Malva theme identity and logo

- **Status:** done
- **Started:** 2026-12-04 15:25
- **Ended:** 2026-12-04 16:02

Load `frontend-design`, `frontend-theming` and `frontend-theming-custom` first.

1. Create `styles/_theme-malva.scss` (light + `.dark-mode` blocks, `color-scheme` in each) and
   `@use` it in `styles.scss`.
2. Add `malva` to `ThemeName`/`SUPPORTED_THEMES` (first entry), to the inline script's list in
   `index.html`, and make it the fallback identity there and in `theme-resolution.ts`; update
   `theme-resolution` / `theme.service` specs.
3. i18n: `theme.malva` = "Malva"; `theme.default` → "Classic" / "Klassisch".
4. Logo: `shared/components/logo` (standalone, OnPush, `size` input, decorative `aria-hidden`
   mark + text wordmark), favicon files in `public/`, `<link rel="icon">` in `index.html`.
5. Record every contrast ratio checked in a comment block at the top of `_theme-malva.scss`, like
   `_theme-default.scss` does.

### Phase B — Self-hosted fonts

- **Status:** done
- **Started:** 2026-12-04 16:09
- **Ended:** 2026-12-04 16:15

1. Replace the Google Fonts `<link>`/`preconnect` in `index.html` with `@fontsource` packages
   for the families and weights in use (Inter, Public Sans, IBM Plex Mono, Source Serif 4,
   JetBrains Mono), imported once in `styles.scss`. Check every package's licence (expected
   OFL-1.1, compatible with AGPL-3.0-only) and note it in the PR.
2. Verify in the network panel that no request leaves the app's origin on any theme.

### Phase C — App shell and responsive navigation

- **Status:** done
- **Started:** 2026-12-04 15:25
- **Ended:** 2026-12-04 16:09

Load `frontend`, `frontend-angular`, `frontend-angular-cdk`.

1. New `core/components/shell` (sidebar / rail / top bar + drawer as described above), using the
   logo from Phase A; replace `<app-header />` in `app.component.html`. Move the demo badge,
   dark-mode toggle and user menu into it; delete the old header component and its spec once
   nothing uses it.
2. `.app-main` layout: content column beside the sidebar; keep the full-width rule for
   transactions/categories.
3. Nav icons: inline SVG, `aria-label` / visible labels per mode, `aria-current="page"` on the
   active item, focus-visible styles, 44 px touch targets, reduced-motion respected for the drawer.
4. Specs: navigation links, drawer open/close/Escape/focus return, compact mode switching.

### Phase D — Overview page

- **Status:** done
- **Started:** 2026-12-04 15:25
- **Ended:** 2026-12-04 16:02

1. New `features/overview` (component + small pure helpers for the aggregations, each with specs:
   totals per currency, month income/expense, top categories, recent rows).
2. Route `overview` in `app.routes.ts`; `''` and the `**` fallback redirect to it.
3. i18n keys for every label (en + de); amounts and dates through the existing locale-aware
   formatting used elsewhere.
4. Data via `ApiService` directly (see Data loading); no shared source.

### Phase E — Restyle feature pages and other themes in the new shell

- **Status:** done
- **Started:** 2026-12-04 16:15
- **Ended:** 2026-12-04 16:27

1. Accounts, transactions (list + by category), categories, settings, setup and the dialogs:
   spacing, headings and card styling to the airy direction through tokens and component tokens
   only — no hardcoded visual values, no behaviour change.
2. `_primeng-table.scss`: quieter header and row rules for `malva` (dense rows stay).
3. Check all six identities, light and dark, in the shell; add per-theme shell overrides only
   where needed.

### Phase F — Docs and verification

- **Status:** done
- **Started:** 2026-12-04 16:27
- **Ended:** 2026-12-04 16:27

1. `CLAUDE.md` theming bullet (six identities, `malva` is the default), `docs/architecture.md`
   (shell, overview route, landing redirect, self-hosted fonts), README if it describes the UI.
2. Quality gates: typecheck, lint, tests, build, format:check.
3. Browser checks in demo mode at 375, 768 and 1280 px for each identity in light and dark:
   no overlap, no horizontal scroll on the shell, keyboard-only navigation through the shell
   and the drawer, no external font requests, no console errors.
4. The local preview helpers (`packages/backend/public` symlink, `.claude/launch.json`) stay
   untracked; they are never committed.

## Execution

| Step | Agent             | Model / effort  | Wave | Write set                                                                                                                                                                                                                               | Reads                                                   |
| ---- | ----------------- | --------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| A    | implementer       | sonnet / high   | 1    | `styles/_theme-malva.scss`, `styles.scss`, `core/models/theme.model.ts`, `core/utils/theme-resolution*`, `core/services/theme.service.spec.ts`, `index.html` (inline script, icon link), `shared/components/logo/**`, `public/favicon*` | `tokens.scss`, `_theme-default.scss`, theming skills    |
| C    | implementer       | sonnet / high   | 1    | `core/components/shell/**`, `core/components/header/**` (removal), `app.component.*`                                                                                                                                                    | header, user-menu, dark-mode-toggle, `frontend*` skills |
| D    | implementer       | sonnet / medium | 1    | `features/overview/**`, `app.routes.ts`                                                                                                                                                                                                 | api.service, category-matching, accounts component      |
| B    | implementer-light | haiku / low     | 2    | `index.html` (font links), `styles.scss` (font imports), `packages/frontend/package.json`, `pnpm-lock.yaml`                                                                                                                             | Phase A result                                          |
| E    | implementer       | sonnet / medium | 2    | feature `*.scss`, `styles/_primeng-table.scss`, `styles/_theme-{default,greenbar,vault,private,telex}.scss`                                                                                                                             | Phases A, C                                             |
| F    | main session      | —               | 3    | `CLAUDE.md`, `docs/architecture.md`, `README.md`, this plan                                                                                                                                                                             | everything                                              |

Wave 1 steps write disjoint files. No subagent edits `i18n/*.json`: each reports the en/de keys it
needs, and the main session adds them before running the wave's tests. A runs before B because both edit `index.html`. The main
session reviews each wave's diff and runs the quality gates between waves.

## Execution notes

- Phase D: the overview loads its own data (no shared cache), decided at execution start; the
  skip-in-reports rule moved to `core/utils/category-report-flags.ts`, shared with the
  by-category report.
- Phase B: fonts limited to the latin and latin-ext subsets (the first pass imported every subset,
  +40 kB initial CSS); initial bundle 795 kB → 805 kB (the 500 kB budget warning predates this plan).
- Phase E: page padding lives only on `.app-main`, which is also the `@container` for page layouts.
