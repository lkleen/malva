# dockview theme variables by role

Every `--dv-*` variable used in the stylesheet of `dockview-angular@8.11.1`, without the `--dv-` prefix.
After an upgrade, list them again and compare:

```sh
grep -oE -e '--dv-[a-z0-9-]+' node_modules/dockview-angular/dist/styles/dockview.css | sort -u
```

Map each role to the matching token of the project's design system.

| Role | Variables |
| --- | --- |
| Page or content background | `group-view-background-color` |
| Raised surface | `tabs-and-actions-container-background-color`, `context-menu-background-color`, `activegroup-visiblepanel-tab-background-color`, `floating-titlebar-background-color`, `dnd-compass-cell-color` |
| Primary text | `activegroup-visiblepanel-tab-color`, `context-menu-color` |
| Muted text | `activegroup-hiddenpanel-tab-color`, `inactivegroup-visiblepanel-tab-color`, `inactivegroup-hiddenpanel-tab-color` |
| Accent | `active-sash-color`, `drag-over-border-color`, `edge-dock-indicator-color`, `dnd-compass-color`, `smart-guides-color`, `paneview-active-outline-color` |
| Border colour | `tab-divider-color`, `sash-color`, `scrollbar-background-color`, `tabs-container-scrollbar-color`, `paneview-header-border-color`, `dnd-compass-edge-cell-color` |
| Complete border (`1px solid …`) | `separator-border`, `floating-border`, `floating-group-border`, `floating-titlebar-border-bottom` |
| Hover background | `icon-hover-background-color` |
| Translucent highlight | `drag-over-background-color`, `dnd-compass-active-cell-color`, `smart-guides-preview-color` |
| `transparent` | `activegroup-hiddenpanel-tab-background-color`, `inactivegroup-visiblepanel-tab-background-color`, `inactivegroup-hiddenpanel-tab-background-color` |
| Overlay shadow | `floating-box-shadow` |
| Radius | `border-radius`, `sash-border-radius`, `tab-border-radius`, `tab-group-chip-border-radius`, `dropdown-border-radius` |
| Spacing | `spacing-padding`, `tab-margin-inline`, `tab-margin-block`, `tab-group-chip-padding` |
| Small font size | `tab-font-size`, `tabs-and-actions-container-font-size`, `tab-group-chip-font-size` |
| Duration (`0s` under reduced motion) | `transition-duration`, `active-sash-transition-duration`, `active-sash-transition-delay` |
| Derived from other variables | `drag-over-border` (`2px solid var(--dv-drag-over-border-color)`), `tab-margin` (`var(--dv-tab-margin-block) var(--dv-tab-margin-inline)`) |
| Fixed geometry, usually no token | `tabs-and-actions-container-height`, `edge-drop-strip-size`, `floating-titlebar-height`, `wrap-vertical-tab-height`, `tab-close-icon-size`, `pinned-sticky-left`, `tab-group-line-height` |
| Behaviour, no token | `overlay-z-index`, `max-tab-rows`, `floating-group-dragging-opacity`, `tab-group-line-opacity` |

- Set `font-family` on the theme class itself; dockview inherits it.
- Keep the tab strip compact (about 28px high, smallest font step) to leave the space to the content.
- `overlay-z-index` must fit the project's stacking order, below its modals.

Leave unmapped:

- `color-{abyss,gh,mocha,monokai,nord,sol}*`: private palettes of the stock themes.
- `tab-group-color` and its named variants (`-blue`, `-cyan`, `-green`, `-grey`, `-orange`, `-pink`,
  `-purple`, `-red`, `-yellow`), unless the project uses coloured tab groups.
