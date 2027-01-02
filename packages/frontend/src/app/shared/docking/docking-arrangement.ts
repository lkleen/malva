import type {
  AddGroupOptions,
  AddPanelPositionOptions,
  DockviewApi,
  DockviewGroupPanel,
  IDockviewPanel,
} from 'dockview-angular';
import {
  groupsBySide,
  type GroupSize,
  type GroupSizes,
  type GroupsBySide,
  sizeKey,
} from './docking-grid';
import {
  GRID_SIDES,
  sidePanelOf,
  type DockSide,
  type DockingLayout,
  type DockingPanel,
  type GridSide,
} from './docking-layout';

/** What the arrangement functions work on: a view's layout on a live dockview. */
export interface DockingContext {
  readonly api: DockviewApi;
  readonly layout: DockingLayout;
  /** The translated title of a panel. */
  readonly title: (panel: Pick<DockingPanel, 'titleKey'>) => string;
}

/**
 * Keeps a panel's DOM in place when its tab is hidden, it is moved, or the grid around it changes;
 * otherwise it loses its scroll position. That goes for the main panel too.
 */
const RENDERER = 'always';

/** The side panels cannot take more from the main one. */
const MAIN_MINIMUM: GroupSize = { width: 340, height: 180 };

/** For a panel at a side it was not made for. */
const OTHER_SIDE: GroupSize = { width: 290, height: 210 };

/** Fills an empty dockview with the view's default arrangement. */
export function createDefaultLayout(context: DockingContext): void {
  const { api, layout, title } = context;
  // The header can only be left out at creation; without it nothing can be dragged out or closed.
  const mainGroup: DockviewGroupPanel = api.addGroup({ direction: 'right', hideHeader: true });
  api.addPanel({
    id: layout.main.id,
    component: layout.main.id,
    title: title(layout.main),
    renderer: RENDERER,
    minimumWidth: MAIN_MINIMUM.width,
    minimumHeight: MAIN_MINIMUM.height,
    position: { referenceGroup: mainGroup },
  });
  // Nothing can be dropped into it; its edges still take panels.
  mainGroup.api.locked = true;

  for (const panel of layout.panels) addSidePanel(context, panel);
  applyDefaultSizes(context);
  // A panel comes to the front when it is added; the first one of a group belongs there.
  for (const panel of layout.panels) {
    if (panel.tabWith !== undefined) requirePanel(api, panel.tabWith).api.setActive();
  }
}

/** Opens a closed side panel where the default arrangement has it. */
export function addSidePanel(context: DockingContext, panel: DockingPanel): IDockviewPanel {
  const { api, layout, title } = context;
  const neighbour: IDockviewPanel | undefined =
    panel.tabWith === undefined ? undefined : api.getPanel(panel.tabWith);
  return api.addPanel({
    id: panel.id,
    component: panel.id,
    title: title(panel),
    renderer: RENDERER,
    position: neighbour
      ? { referenceGroup: neighbour.group }
      : (positionOn(api, layout, panel.side) as AddPanelPositionOptions),
    ...(panel.side === 'bottom' ? { initialHeight: panel.size } : { initialWidth: panel.size }),
  });
}

/** Docks an open side panel at a side of the main panel, below or beside what is there already. */
export function dockPanel(context: DockingContext, id: string, side: DockSide): void {
  const { api, layout } = context;
  const panel: IDockviewPanel = requirePanel(api, id);
  const last: string | undefined = sideGroups(api, layout)[side].at(-1);
  if (last === panel.group.id && panel.group.panels.length === 1) return; // It is there already.
  // A new group first: `moveTo` cannot place a panel at the edge of the whole layout.
  const group: DockviewGroupPanel = api.addGroup(positionOn(api, layout, side));
  panel.api.moveTo({ group });
  if (sideGroups(api, layout)[side].length === 1) {
    setExtent(group, side, extentAt(sidePanelOf(layout, id), side));
  }
}

/**
 * A new side is docked at the edge of the whole layout or next to the main panel only, depending on
 * {@link DockingLayout.fullWidthBottom}. A side that is taken already is split further.
 */
function positionOn(api: DockviewApi, layout: DockingLayout, side: DockSide): AddGroupOptions {
  const last: string | undefined = sideGroups(api, layout)[side].at(-1);
  if (last !== undefined) {
    return {
      referenceGroup: requireGroup(api, last),
      direction: side === 'bottom' ? 'right' : 'below',
    };
  }
  const direction: 'left' | 'right' | 'below' = side === 'bottom' ? 'below' : side;
  const atLayoutEdge: boolean = (side === 'bottom') === (layout.fullWidthBottom === true);
  return atLayoutEdge
    ? { direction }
    : { referenceGroup: requirePanel(api, layout.main.id).group, direction };
}

function applyDefaultSizes(context: DockingContext): void {
  const { api, layout } = context;
  const sides: GroupsBySide = sideGroups(api, layout);
  // Twice, because giving one side its size also takes from or adds to the other sides.
  for (let pass = 0; pass < 2; pass += 1) {
    for (const side of ['left', 'right', 'bottom'] as const) {
      const groups: readonly DockviewGroupPanel[] = sides[side].map(
        (id: string): DockviewGroupPanel => requireGroup(api, id),
      );
      if (groups.length === 0) continue;
      const panels: readonly DockingPanel[] = groups.map(
        (group: DockviewGroupPanel): DockingPanel => sidePanelOf(layout, group.panels[0].id),
      );
      setExtent(groups[0], side, panels[0].size);
      const shares: readonly number[] = panels.map((panel: DockingPanel) => panel.share ?? 1);
      const allShares: number = shares.reduce((sum: number, share: number) => sum + share, 0);
      const length = (group: DockviewGroupPanel): number =>
        side === 'bottom' ? group.api.width : group.api.height;
      const available: number = groups.reduce(
        (sum: number, group: DockviewGroupPanel) => sum + length(group),
        0,
      );
      groups.slice(0, -1).forEach((group: DockviewGroupPanel, index: number): void => {
        const share: number = Math.round((available * shares[index]) / allShares);
        group.api.setSize(side === 'bottom' ? { width: share } : { height: share });
      });
    }
  }
}

/** The sizes of the visible groups around the main panel. */
export function measureGroups(api: DockviewApi, layout: DockingLayout): GroupSizes {
  const sides: GroupsBySide = sideGroups(api, layout);
  return new Map<string, GroupSize>(
    GRID_SIDES.flatMap((side: GridSide): [string, GroupSize][] =>
      sides[side]
        .map((id: string): DockviewGroupPanel => requireGroup(api, id))
        .filter((group: DockviewGroupPanel): boolean => group.api.isVisible)
        .map((group: DockviewGroupPanel): [string, GroupSize] => [
          sizeKey(side, group.id),
          { width: group.api.width, height: group.api.height },
        ]),
    ),
  );
}

/**
 * Gives every side the size it had, so that the main panel alone gains or gives the difference.
 * The length along the main panel is only restored between the stacked groups of a side, and only
 * when none has joined them: a group that has a side to itself always spans it, and a new one keeps
 * the half it was given.
 */
export function restoreSizes(api: DockviewApi, layout: DockingLayout, sizes: GroupSizes): void {
  const sides: GroupsBySide = sideGroups(api, layout);
  for (let pass = 0; pass < 2; pass += 1) {
    for (const side of GRID_SIDES) {
      const vertical: boolean = side === 'left' || side === 'right';
      const stacked: boolean =
        sides[side].length > 1 &&
        sides[side].every((id: string): boolean => sizes.has(sizeKey(side, id)));
      for (const id of sides[side]) {
        const size: GroupSize | undefined = sizes.get(sizeKey(side, id));
        const group: DockviewGroupPanel = requireGroup(api, id);
        if (size === undefined || !group.api.isVisible) continue;
        if (stacked) group.api.setSize({ ...size });
        else group.api.setSize(vertical ? { width: size.width } : { height: size.height });
      }
    }
  }
}

export function sideGroups(api: DockviewApi, layout: DockingLayout): GroupsBySide {
  return groupsBySide(api.toJSON(), layout.main.id);
}

/** A panel's size is meant for its own side; a width says nothing about a good height. */
function extentAt(panel: DockingPanel, side: GridSide): number {
  const vertical = (at: GridSide): boolean => at === 'left' || at === 'right';
  if (vertical(side) === vertical(panel.side)) return panel.size;
  return vertical(side) ? OTHER_SIDE.width : OTHER_SIDE.height;
}

/**
 * After the user dragged or closed a panel: dockview halves what a panel is dropped next to and
 * shares freed space out. The sides keep the size they had, and a side that is new gets the size its
 * panel is meant for.
 */
export function settleSizes(context: DockingContext, before: GroupSizes): void {
  const { api, layout } = context;
  restoreSizes(api, layout, before);
  const sides: GroupsBySide = sideGroups(api, layout);
  for (const side of GRID_SIDES) {
    if (sides[side].length !== 1 || before.has(sizeKey(side, sides[side][0]))) continue;
    const group: DockviewGroupPanel = requireGroup(api, sides[side][0]);
    setExtent(group, side, extentAt(sidePanelOf(layout, group.panels[0].id), side));
  }
}

function setExtent(group: DockviewGroupPanel, side: GridSide, size: number): void {
  group.api.setSize(side === 'left' || side === 'right' ? { width: size } : { height: size });
}

export function requirePanel(api: DockviewApi, id: string): IDockviewPanel {
  const panel: IDockviewPanel | undefined = api.getPanel(id);
  if (!panel) throw new Error(`the panel "${id}" is not open`);
  return panel;
}

export function requireGroup(api: DockviewApi, id: string): DockviewGroupPanel {
  const group: DockviewGroupPanel | undefined = api.groups.find(
    (candidate: DockviewGroupPanel): boolean => candidate.id === id,
  );
  if (!group) throw new Error(`the group "${id}" does not exist`);
  return group;
}
