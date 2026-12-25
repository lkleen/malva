import type { SerializedDockview } from 'dockview-angular';
import { GRID_SIDES, type DockingLayout, type DockingPanel, type GridSide } from './docking-layout';

/** What a saved or live layout holds in one group. */
interface GroupState {
  readonly id: string;
  readonly views: readonly string[];
  readonly locked?: unknown;
  readonly hideHeader?: unknown;
}

interface GridNode {
  readonly type: 'leaf' | 'branch';
  readonly data: unknown;
  readonly size?: number;
}

export interface GroupSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Sizes of the groups around the main panel, by {@link sizeKey}. The side is part of the key,
 * because dockview keeps a group when it is dragged elsewhere: the width it had at the bottom must
 * not be applied when it is on the right.
 */
export type GroupSizes = ReadonlyMap<string, GroupSize>;

export function sizeKey(side: GridSide, groupId: string): string {
  return `${side}/${groupId}`;
}

/** The group ids on each side of the main panel, in reading order. */
export type GroupsBySide = Readonly<Record<GridSide, readonly string[]>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function childrenOf(node: GridNode): readonly GridNode[] {
  return node.type === 'branch' ? (node.data as readonly GridNode[]) : [];
}

function groupsIn(node: GridNode): readonly GroupState[] {
  if (node.type === 'leaf') return [node.data as GroupState];
  return childrenOf(node).flatMap(groupsIn);
}

function holds(node: GridNode, panelId: string): boolean {
  return groupsIn(node).some((group: GroupState): boolean => group.views.includes(panelId));
}

/**
 * Which groups lie on which side of the main panel. On the way down to it, the siblings before it
 * are left of or above it and those after it right of or below it; the direction of the split
 * alternates with every level.
 */
export function groupsBySide(layout: SerializedDockview, mainPanel: string): GroupsBySide {
  const sides: Record<GridSide, string[]> = { left: [], right: [], top: [], bottom: [] };
  let node: GridNode = layout.grid.root as GridNode;
  let horizontal: boolean = String(layout.grid.orientation) === 'HORIZONTAL';
  if (!holds(node, mainPanel)) throw new Error(`the layout has no main panel "${mainPanel}"`);
  while (node.type === 'branch') {
    const children: readonly GridNode[] = childrenOf(node);
    const mainIndex: number = children.findIndex((child: GridNode): boolean =>
      holds(child, mainPanel),
    );
    const [before, after]: readonly [GridSide, GridSide] = horizontal
      ? ['left', 'right']
      : ['top', 'bottom'];
    children.forEach((child: GridNode, index: number): void => {
      if (index === mainIndex) return;
      // A group without panels is an invisible placeholder of dockview's own.
      const ids: string[] = groupsIn(child)
        .filter((group: GroupState): boolean => group.views.length > 0)
        .map((group: GroupState): string => group.id);
      sides[index < mainIndex ? before : after].push(...ids);
    });
    node = children[mainIndex];
    horizontal = !horizontal;
  }
  return sides;
}

/**
 * The sizes of the groups in a saved layout, scaled to the size the view has now. A node's `size` is
 * its length along the split it is part of; across it, it is as long as the split. The root's is the
 * length across.
 */
export function savedSizes(params: {
  readonly saved: SerializedDockview;
  readonly mainPanel: string;
  readonly now: GroupSize;
}): GroupSizes {
  const { saved, mainPanel, now } = params;
  const scaleX: number = now.width / saved.grid.width;
  const scaleY: number = now.height / saved.grid.height;
  const sizes = new Map<string, GroupSize>();
  const visit = (node: GridNode, horizontal: boolean, across: number): void => {
    for (const child of childrenOf(node)) {
      const along: number = child.size ?? 0;
      if (child.type === 'branch') {
        visit(child, !horizontal, along);
        continue;
      }
      const [width, height]: readonly [number, number] = horizontal
        ? [along, across]
        : [across, along];
      sizes.set((child.data as GroupState).id, {
        width: Math.round(width * scaleX),
        height: Math.round(height * scaleY),
      });
    }
  };
  const root: GridNode = saved.grid.root as GridNode;
  visit(root, String(saved.grid.orientation) === 'HORIZONTAL', root.size ?? 0);
  const sides: GroupsBySide = groupsBySide(saved, mainPanel);
  return new Map<string, GroupSize>(
    GRID_SIDES.flatMap((side: GridSide): [string, GroupSize][] =>
      sides[side].flatMap((id: string): [string, GroupSize][] => {
        const size: GroupSize | undefined = sizes.get(id);
        return size === undefined ? [] : [[sizeKey(side, id), size]];
      }),
    ),
  );
}

function isGridNode(value: unknown): value is GridNode {
  if (!isRecord(value)) return false;
  if (value['type'] === 'leaf') {
    const group: unknown = value['data'];
    return isRecord(group) && typeof group['id'] === 'string' && Array.isArray(group['views']);
  }
  return (
    value['type'] === 'branch' && Array.isArray(value['data']) && value['data'].every(isGridNode)
  );
}

/**
 * Whether a stored value is a layout this view can show: only panels the view has, each at most
 * once, and the main panel alone in its locked, headerless group of the grid. Anything else is
 * from another version of the view, or broken.
 */
export function isUsableLayout(value: unknown, layout: DockingLayout): value is SerializedDockview {
  if (!isRecord(value) || !isRecord(value['grid']) || !isRecord(value['panels'])) return false;
  const root: unknown = value['grid']['root'];
  if (!isGridNode(root) || value['grid']['maximizedNode'] !== undefined) return false;

  const mainGroup: GroupState | undefined = groupsIn(root).find((group: GroupState): boolean =>
    group.views.includes(layout.main.id),
  );
  if (mainGroup?.views.length !== 1) return false;
  if (mainGroup.locked !== true || mainGroup.hideHeader !== true) return false;

  const known: ReadonlySet<string> = new Set<string>([
    layout.main.id,
    ...layout.panels.map((panel: DockingPanel): string => panel.id),
  ]);
  const placed: readonly unknown[] = allViews(value);
  return (
    placed.every((id: unknown): boolean => typeof id === 'string' && known.has(id)) &&
    new Set<unknown>(placed).size === placed.length &&
    Object.keys(value['panels']).length === placed.length
  );
}

/** The panel ids in every `views` list: of the grid as well as of floating groups. */
function allViews(value: unknown): readonly unknown[] {
  if (Array.isArray(value)) return value.flatMap(allViews);
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, child]: [string, unknown]): readonly unknown[] =>
    key === 'views' && Array.isArray(child) ? child : allViews(child),
  );
}
