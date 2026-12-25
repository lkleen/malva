---
name: angular-docking-layout
description: Dockable panel layouts in Angular with dockview-angular — one shared docking host, declarative layouts per view, panel ids and translated titles, default arrangement and sizing, a locked main panel, collapsing sides, maximise, layout persistence and restore, theming the --dv-* variables, floating and popout windows, resizable splits inside a panel, and testing. Use whenever a dock, panel, splitter, floating or popout window, or saved panel arrangement is added, changed or reviewed in an Angular project, and when choosing a docking library.
---

# Angular Docking Layout

Conventions for user-arrangeable panels (dock, tab, split, float, pop out) built on
`dockview-angular`.

The API facts below were checked against `dockview-angular@8.11.1` / `dockview-core@8.11.1`
(sections 8 and 10 only against 8.3.1). Check them
against the installed typings and source before relying on them with another version, and re-check this
skill on every upgrade.

The examples use a view with a central `main` panel, a `list` on the left, and `details` above
`preview` on the right. Replace these with the project's own panels.

## 0. Confirm the library

- Docking is worth a dependency only when users must be able to **rearrange** panels. For fixed or
  merely collapsible areas use plain flex/grid; for one fixed side panel use the component library's
  drawer.
- Use the docking library the project already has. If it has none, propose `dockview-angular`
  (MIT, official Angular binding, serialisable layouts, themed through CSS variables) and wait for
  confirmation before installing it.
- **dockview is open core.** The options `keyboardNavigation`, `autoHideEdgeGroups`, `dockToEdgeGroups`,
  `dndCompass`, `smartGuides`, `layoutHistory`, `pinnedTabs` and `overflow` (`wrap`, `maxRows`, `search`,
  `mru`) need the separately licensed `dockview-enterprise`; without it they only log an error. Don't
  plan with them unless the project has that licence.
- Never hand-roll drop zones, split trees or popout windows on CDK `DragDrop`, and never add a second
  docking library next to the first.

## 1. One host talks to dockview

- A single shared `DockingHost` component wraps `<dv-dockview>` and is the **only** code that touches
  `DockviewApi`. Features call the host's methods (`togglePanel`, `maximizeMainPanel`, `resetLayout`,
  `popoutPanel`) and exchange data through a store.
- Load it only from lazily loaded features, never in the initial bundle.
- Each view describes its arrangement declaratively. A new docked view adds its own description next to
  its feature, never a branch inside the host:

```ts
export type DockingTitles = Readonly<Record<string, string>>;

export interface DockingLayout {
  /** Persistence slot, unique per view. */
  readonly storageKey: string;
  /** The one locked panel (section 4). */
  readonly mainPanel: string;
  /** Panel id → i18n key. */
  readonly titleKeys: Readonly<Record<string, string>>;
  /** Builds the default arrangement on an empty API. */
  createDefault(api: DockviewApi, titles: DockingTitles): void;
  /** Re-adds one closed side panel at its default position. */
  addSidePanel(api: DockviewApi, id: string, titles: DockingTitles): IDockviewPanel;
  /** Panels added after users may already have saved a layout (section 6). */
  readonly introducedPanels?: readonly string[];
}
```

- The host takes `[layout]` and `[panels]` (panel id → component) as inputs.
- **One dockview instance per view.** Top-level tabs that switch between whole views are ordinary
  navigation, not dockview panels. Destroy the instance when its view closes; never keep a hidden one
  alive for a closed view.

## 2. Panel ids and titles

- Every panel has a stable, lowercase id, defined once in an `as const` object with a derived union
  type. Ids end up in saved layouts, so renaming one invalidates them.
- Keep a separate list of the side panels. Anything that means "every panel the user controls" iterates
  that list, because the main panel can be neither closed nor re-added.
- Titles come from i18n, never from literals.
- **dockview stores the title string and does not re-read it.** After a language change, and after
  restoring a layout saved in another language, call `panel.api.setTitle()` on every open panel, e.g.
  from an `effect` that reads the translated titles.

## 3. Default arrangement

**Wait for real geometry.** `ready` fires from `ngOnInit`, before the browser has laid out the host, while
dockview still reports a 100×100 placeholder. A layout built then is rescaled later and the default
proportions are lost. Before building or restoring, wait frame by frame until `api.width` / `api.height`
match the host element's (rounded) client size. Cap the wait (about 30 frames), so that a view opened in
a hidden tab still gets a layout, and cancel the pending frame on destroy.

**Create the main group first**, then add the panel into it (section 4 explains why):

```ts
export function createDefaultLayout(api: DockviewApi, titles: PanelTitles): void {
  const mainGroup: DockviewGroupPanel = api.addGroup({
    direction: 'right', // on an empty component: the only, full-size group
    hideHeader: true, // construction-only, there is no setter
  });
  api.addPanel({
    id: PANEL_IDS.main,
    component: PANEL_IDS.main,
    title: titles.main,
    position: { referenceGroup: mainGroup }, // no direction: inside the group
  });
  mainGroup.api.locked = true;

  for (const id of SIDE_PANEL_IDS) addDefaultPanel(api, id, titles);
  for (const id of SIDE_PANEL_IDS) applyDefaultSize(api, id);
}
```

- **One function owns each side panel's default position** (`addDefaultPanel`), so reopening a closed
  panel puts it where the default layout would.
- **`addPanel` throws when `referencePanel` does not exist.** A panel positioned relative to another
  side panel needs a fallback for when that one is closed: `preview` goes below `details`, or right of
  `main` if `details` is gone.
- **`initialWidth` / `initialHeight` are only hints**, and every further `addPanel` redistributes the
  space. Apply the sizes again with `panel.api.setSize()` once all panels are in place.
- **Add every panel with `renderer: 'always'`, the main one too.** With the default, a panel's DOM is
  detached when it is moved, its tab is hidden or the grid around it changes, and its scroll position is
  lost. The content then lies in an overlay, so style the panel's own element (`panel.view.content.element`),
  not the group, for a padding.
- **A panel component that throws during creation makes `addPanel` throw**, which leaves the layout half
  built. Check a new panel's component in the browser, not only the layout function.
- `api.width` / `api.height` of a freshly floated group can still be the 100×0 placeholder; read
  `group.api.boundingBox` instead.
- There is no percentage API. Derive proportional sizes from `api.height` / `api.width`, with a fixed
  fallback in case they are still `0`.

## 4. The main panel is locked

The view's primary content stays in place: always present, exactly once, never closed, dragged away,
floated or popped out. dockview has no per-panel `closable` flag and no hook to veto a removal, so it
takes two group-level settings together:

| Setting | Effect | When it can be set |
| --- | --- | --- |
| `hideHeader: true` | no tab strip, so nothing to drag or close | only in `addGroup()` |
| `group.api.locked = true` | nothing can be dropped into the group | at runtime |

Neither is enough alone: `locked` does not stop a panel from being dragged *out*. Don't replace this
with a custom tab that intercepts the close button.

Neither setting limits API calls: `removePanel()` does remove the main panel. The host's `togglePanel` and
`popoutPanel` therefore throw when given the main panel's id. This also protects
content that does not survive being moved to another DOM parent or document, such as WebGL canvases,
diagram editors, maps or iframes.

Side panels have none of these limits. A view menu lists them with their open state and closes or
reopens them. Keep that state in a signal fed by `onDidAddPanel` / `onDidRemovePanel`.

## 5. Give the main panel the space

- No padding around the host, and at most one dense row of toolbar or status bar above and below.
- Set a panel's `minimumWidth` only to what its content really needs.
- The host element and `<dv-dockview>` need a real size (`display: block; block-size: 100%`, plus
  `min-block-size: 0` inside a flex column), because dockview measures its container.

### Hidden columns lose their size

When every group in a column or row is hidden, showing the groups again **does not restore how the
column was split** (8.11.1: a 600/250 split came back as 100/750). The freed space also goes to a
neighbouring group, which can be another side panel instead of the main one. In 8.3.1 maximising and
`toJSON()` while maximised had the same effect; in 8.11.1 both restored all sizes in a check with one
and with two stacked side groups. Therefore:

- **Maximise only through the host.** It records the size of every visible grid group, calls
  `api.maximizeGroup(panel)`, and re-applies the sizes when `onDidMaximizedGroupChange` reports
  `isMaximized: false`, however the maximise ended.
- **Collapse a side only through the host** (`group.api.setVisible(false)` on its groups). Record the
  sizes first, restore that side's on expand, and re-apply the other sides' after every toggle so that
  the main panel absorbs the difference. Restore only the extent a side owns: a group spanning the
  whole split shares its other extent with the main panel.
- **Never save a layout while a group is maximised or a side is collapsed** (section 6).

### Collapsing a side

- Work out which groups lie on which side from the grid tree in `api.toJSON().grid`: on the path to the
  main group, siblings before it are left or top, siblings after it right or bottom, depending on the
  branch's orientation.
- Ignore grid groups without panels. dockview keeps an empty, hidden placeholder for every popout.
- Put the toggle on the main panel's inner edge as an overlay, and inset the main content by its
  thickness, so it neither covers content nor resizes the grid. Show it only for sides that have
  panels, and not while maximised. It is a real `<button>` with `aria-expanded`, a translated label
  and a larger hit area under `pointer: coarse`.
- dockview's own edge groups (`addEdgeGroup`) hold a single group per edge, so they cannot stack two
  panels on one side. Consider them only when one group per edge is enough.

## 6. Persistence

A `LayoutPersistenceService` with `restore`, `watch` and `reset` saves each view's layout under
`<app>.layout.<storageKey>`. It never builds a layout: `restore()` returns `false` and the host builds
the default. Inject the `Storage` through a token so tests can replace it.

**Restore**

1. Parse the JSON and validate it before applying: a `grid.root`, a `panels` record, no
   `grid.maximizedNode`, only panel ids the view still has, and the main panel **exactly once**. Count
   it across every serialised `views` array, which covers grid, floating and popout groups.
2. Call `api.fromJSON()`. On failure it clears the component and **rethrows**.
3. If parsing, validation or `fromJSON()` fails, log a warning, delete the entry and return `false`.
   This is a deliberate exception to "never swallow exceptions": a broken saved layout must not make
   the view unusable, and the default is a known-good result.

**Sizes after a restore.** With a theme `gap`, `fromJSON()` does not count the gaps (8.11.1): the side
groups come back 1–2 px smaller each time, and that adds up. Set the sizes from the saved JSON again with
`setSize()`, scaled to the current size of the view.

**Save**

- Save on `api.onDidLayoutChange`, debounced (about 300 ms), because a drag fires it continuously.
- Serialise when the change is reported and store that string later. On the final flush dockview may be
  disposed already. Compare with the layout at the start: change events arrive late, so the first one can
  be about the default.
- Start watching only after the layout is built, so the default is not stored as a user's choice.
- The function that stops watching also flushes a pending save, so a change made just before closing
  the view is kept.
- Skip saving while a group is maximised or a side is collapsed. The previous arrangement stays stored.

**Changes over time**

- **Reset layout** is a visible user action: delete the entry, drop recorded sizes, `api.clear()`, build
  the default.
- **A panel added in a later release is missing from saved layouts**, and those users would never learn
  about it. List it in `introducedPanels`, add it once to a restored layout, and store that it was
  offered. If the user then closes it, it stays closed.

## 7. Theming

- Define one project theme class and pass it as `[theme]` (`{ name, className, colorScheme }`). Don't
  use the stock `dockview-theme-*` classes: they hardcode colours unrelated to the project's tokens.
- Load the structural stylesheet `dockview-angular/dist/styles/dockview.css` once. It has about 160 kB
  (mostly stock themes, 9 kB transferred), so when the initial bundle is tight, build it as its own file
  (`{ "input": …, "bundleName": "dockview", "inject": false }` in `angular.json`) and let the host add the
  `<link>` and wait for it before it renders `<dv-dockview>`. Check `link.sheet.cssRules` on `load`: a
  server with an SPA fallback answers a missing file with the app's page, which fires `load` too.
- Map every `--dv-*` variable to a design token. The full list by role is in
  `references/theme-variables.md`. Look the token names up in the project; never write them from memory.
- Tokens already change with light and dark mode, so the theme class needs no dark variant.
- dockview does not handle `prefers-reduced-motion`. Set its duration variables to `0s` there.

See `frontend-theming` for the token contract.

## 8. Floating and popout windows

- Side panels may float (`addFloatingGroup`) or open in their own window (`addPopoutGroup`), the main
  panel may not. `addPopoutGroup` resolves to `false` when the browser blocks the window; tell the user.
- **The popout page must exist.** dockview opens `/popout.html` by default (`popoutUrl` changes it).
  Ship it as a static asset with an empty body and **no script**, which would start a second app.
- **Prepare the popout document in `api.onDidAddPopoutGroup`**, not in the `onDidOpen` option.
  `onDidOpen` runs before the window has loaded, so its changes are lost, and it never runs for popouts
  restored by `fromJSON()`.
- A popout is a separate document and inherits nothing. dockview copies the stylesheets; the host must
  - copy `<link rel="stylesheet">` and `<style>` elements still missing there, without duplicates,
  - mirror the theme and dark-mode classes and `color-scheme` from the opener's `<html>`, and mirror
    them again when the user switches theme while the popout is open,
  - install document-level listeners (shortcuts, context-menu guards) there too.
- Code inside a panel uses `element.ownerDocument` and its `defaultView`, not the global `document` and
  `window`, or it acts on the wrong window once popped out.

**Non-modal cards outside the docking layout** (floating info or tool windows mounted in the app shell)
need an explicit lifetime. Decide for each:

- **View-owned:** opened with an owner, closed when that view is left or destroyed, and only by the
  view that owns it. Opening it from another view transfers ownership.
- **View-independent:** survives view changes and closes with the data it shows.

Without that decision, stale cards stay open over unrelated views.

## 9. Angular integration

- **dockview assigns panel props directly to the component instance** (`instance[key] = value`), it does
  not call `setInput()`. Declare `api`, `containerApi` and `params` as plain writable fields. A signal
  `input()` would be overwritten by the raw value and fail when called.

```ts
export class DetailsPanel implements DockingPanelContext {
  api!: DockviewPanelApi;
  containerApi!: DockviewApi;
  params!: Record<string, unknown>;
}
```

- An `OnPush` component is not refreshed by these assignments. When it shows them (header actions:
  `group`, `activePanel`, `location`), declare setters that write to signals.
- These fields are set after construction and before the first change detection, so don't read them in
  the constructor or in field initialisers. Use `afterNextRender()` for work that needs the DOM.
- Panels talk to the view through an injected signal store, never through a reference to another panel's
  component or to the main panel's rendering engine. `params` is only for data that must be saved with
  the layout.
- `[components]` expects a mutable `Record<string, …>`; spread a readonly map into a new object.
- The host does everything from the `(ready)` output. Its methods throw while the API does not exist.
- **Never call `api.dispose()`.** The Angular component does it. The host cleans up only its own
  subscriptions, observers, pending frames and the persistence watcher.

### Sizes after dragging

A drop halves the group it lands next to, and a closed panel's space goes to any neighbour. To keep the
sides stable, listen to `api.onDidMutateLayout` with `origin === 'user'` and re-apply the last known sizes.
Remember them per side **and** group: a group dragged as a whole keeps its id, and its old width would be
applied at the new side.

### Keyboard access

Tabs are focusable and follow the arrow keys, but the free packages offer no keyboard docking, and the
splitters (`.dv-sash`) cannot be focused. Give every side panel a menu with move left/right/bottom, float,
maximise and close (`panel.api.moveTo()`, `addFloatingGroup()`), and move the focus to the panel's tab
afterwards. Make the splitters focusable separators and move them by dispatching the pointer events of a
drag (`pointerdown` on the sash, `pointermove` and `pointerup` on the document), which keeps all of
dockview's size rules.

## 10. Resizable split inside a panel

A split whose divider the user drags goes through one shared `SplitHost` on dockview's `dv-splitview`,
the only code that touches `SplitviewApi`. A split nobody resizes stays plain flex/grid.

- Set the orientation with `api.updateOptions({ orientation: Orientation.VERTICAL })` in `(ready)`. The
  `orientation` input is typed in lowercase, but the core compares against the enum's uppercase values.
- Register the templates of all panes up front, including hidden ones. Each needs exactly one root
  element, because dockview hosts only the first root node.
- Sizes set before the first layout collapse to zero. Call `api.layout(width, height)` with the host's
  size first, and if the host has no height yet, wait for its `ResizeObserver`.
- Recompute the sizes only when the set of panes changes. Otherwise leave the user's divider alone.

## 11. Testing

- **Don't mount a real dockview in jsdom.** It depends on layout measurements jsdom does not provide.
  Check docking, dragging and popouts in a browser or in e2e tests.
- Test `createDefaultLayout()` and `addDefaultPanel()` against a hand-written fake `DockviewApi`: the
  main group's `hideHeader` and `locked`, each panel's position, and the fallback for a missing
  reference panel.
- Test the persistence service with a fake API and fake `Storage`: valid layout, missing entry, corrupt
  JSON, unknown panel, main panel missing or duplicated, `fromJSON()` throwing, debounce, flush on stop,
  no save while maximised or collapsed.
- Test the size and side calculations as pure functions.
- Test the host with an overridden empty template, which keeps its DI, inputs and not-ready guards
  covered.

## Review checklist

- [ ] Only the shared hosts touch `DockviewApi` / `SplitviewApi`; the library is loaded lazily.
- [ ] Panel ids are constants, titles are translated and updated on language change.
- [ ] The layout is built only after dockview has real dimensions, and default sizes are re-applied.
- [ ] The main group is created with `hideHeader` and is `locked`; it cannot be closed, floated or popped
      out.
- [ ] Maximise and collapse keep the other panels' sizes and are never saved.
- [ ] A corrupt or outdated saved layout falls back to the default; "Reset layout" works.
- [ ] Panels added since the last release reach users with a saved layout.
- [ ] No stock theme and no hardcoded colours; light, dark and reduced motion were checked.
- [ ] Popouts have styles and the right colour scheme, also after a reload.
