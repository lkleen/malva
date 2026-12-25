import type { DockviewApi, SerializedDockview } from 'dockview-angular';
import type { GridSide } from '../docking-layout';

/** One call that changed the arrangement, for specs that are about the order of commands. */
export type Command = readonly [name: string, ...details: unknown[]];

export interface FakePanel {
  readonly id: string;
  group: FakeGroup;
  readonly api: {
    title: string | undefined;
    setTitle(title: string): void;
    setActive(): void;
    moveTo(target: { group: FakeGroup }): void;
  };
}

export class FakeGroup {
  readonly panels: FakePanel[] = [];
  readonly element: HTMLElement = document.createElement('div');
  visible = true;
  width = 100;
  height = 100;
  locked = false;
  hideHeader = false;

  constructor(
    readonly id: string,
    readonly side: GridSide | 'main' | 'floating',
    private readonly dock: FakeDockview,
  ) {}

  readonly api = ((): object => {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const group: FakeGroup = this;
    return {
      get isVisible(): boolean {
        return group.visible;
      },
      get width(): number {
        return group.width;
      },
      get height(): number {
        return group.height;
      },
      get location(): { type: string } {
        return { type: group.side === 'floating' ? 'floating' : 'grid' };
      },
      get locked(): boolean {
        return group.locked;
      },
      set locked(value: boolean) {
        group.locked = value;
      },
      isMaximized: (): boolean => group.dock.maximized === group,
      setVisible: (visible: boolean): void => {
        group.visible = visible;
      },
      setSize: (size: { width?: number; height?: number }): void => {
        group.width = size.width ?? group.width;
        group.height = size.height ?? group.height;
      },
    };
  })() as {
    readonly isVisible: boolean;
    readonly width: number;
    readonly height: number;
    locked: boolean;
    setVisible(visible: boolean): void;
    setSize(size: { width?: number; height?: number }): void;
  };
}

interface Position {
  readonly referenceGroup?: FakeGroup;
  readonly direction?: string;
}

const SIDE_OF: Readonly<Record<string, GridSide>> = {
  left: 'left',
  right: 'right',
  above: 'top',
  below: 'bottom',
};

/**
 * Stands in for dockview, which needs a real layout engine. It only knows on which side of the main
 * panel a group lies, not how space is shared out: that is checked in the browser.
 */
export class FakeDockview {
  readonly width = 1300;
  readonly height = 800;
  groups: FakeGroup[] = [];
  maximized: FakeGroup | null = null;
  readonly commands: Command[] = [];
  readonly fromJSON = vi.fn<(value: SerializedDockview) => void>();
  private nextGroup = 1;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  get panels(): FakePanel[] {
    return this.groups.flatMap((group: FakeGroup): FakePanel[] => group.panels);
  }

  get api(): DockviewApi {
    return this as unknown as DockviewApi;
  }

  readonly onDidLayoutChange = this.event('layout');
  readonly onDidMaximizedGroupChange = this.event('maximized');
  readonly onDidMutateLayout = this.event('mutate');

  /** Reports a change the way dockview does. */
  emit(name: 'layout' | 'maximized' | 'mutate', event: unknown = {}): void {
    for (const listener of [...(this.listeners.get(name) ?? [])]) listener(event);
  }

  getPanel(id: string): FakePanel | undefined {
    return this.panels.find((panel: FakePanel): boolean => panel.id === id);
  }

  addGroup(options: Position & { hideHeader?: boolean }): FakeGroup {
    const side: GridSide | 'main' = this.groups.length === 0 ? 'main' : this.sideFor(options);
    const group = new FakeGroup(String(this.nextGroup++), side, this);
    group.hideHeader = options.hideHeader === true;
    const after: number = options.referenceGroup
      ? this.groups.indexOf(options.referenceGroup) + 1
      : this.groups.length;
    this.groups.splice(after, 0, group);
    this.commands.push(['addGroup', side, options.direction]);
    return group;
  }

  addPanel(options: { id: string; title: string; position: Position }): FakePanel {
    const { referenceGroup, direction } = options.position;
    const group: FakeGroup =
      referenceGroup !== undefined && direction === undefined
        ? referenceGroup
        : this.addGroup(options.position);
    const panel: FakePanel = {
      id: options.id,
      group,
      api: {
        title: options.title,
        setTitle(title: string): void {
          this.title = title;
        },
        setActive: (): void => void this.commands.push(['setActive', options.id]),
        moveTo: (target: { group: FakeGroup }): void => this.move(panel, target.group),
      },
    };
    group.panels.push(panel);
    this.commands.push(['addPanel', options.id, group.id]);
    return panel;
  }

  removePanel(panel: FakePanel): void {
    panel.group.panels.splice(panel.group.panels.indexOf(panel), 1);
    this.dropEmptyGroups();
  }

  addFloatingGroup(panel: FakePanel): void {
    const group = new FakeGroup(String(this.nextGroup++), 'floating', this);
    this.groups.push(group);
    this.move(panel, group);
  }

  maximizeGroup(panel: FakePanel): void {
    this.maximized = panel.group;
  }

  hasMaximizedGroup(): boolean {
    return this.maximized !== null;
  }

  exitMaximizedGroup(): void {
    this.maximized = null;
  }

  clear(): void {
    this.groups = [];
    this.commands.push(['clear']);
  }

  toJSON(): SerializedDockview {
    const leaf = (group: FakeGroup, size: number): object => ({
      type: 'leaf',
      size,
      data: {
        id: group.id,
        views: group.panels.map((panel: FakePanel): string => panel.id),
        ...(group.locked ? { locked: true } : {}),
        ...(group.hideHeader ? { hideHeader: true } : {}),
      },
    });
    const at = (side: FakeGroup['side']): FakeGroup[] =>
      this.groups.filter((group: FakeGroup): boolean => group.side === side);
    const column = (groups: FakeGroup[]): object[] =>
      groups.length === 0
        ? []
        : [
            {
              type: 'branch',
              size: groups[0].width,
              data: groups.map((group: FakeGroup): object => leaf(group, group.height)),
            },
          ];
    const row = (groups: FakeGroup[]): object[] =>
      groups.length === 0
        ? []
        : [
            {
              type: 'branch',
              size: groups[0].height,
              data: groups.map((group: FakeGroup): object => leaf(group, group.width)),
            },
          ];
    const main: FakeGroup[] = at('main');
    return {
      grid: {
        orientation: 'HORIZONTAL',
        width: this.width,
        height: this.height,
        root: {
          type: 'branch',
          size: this.height,
          data: [
            ...column(at('left')),
            {
              type: 'branch',
              size: main[0]?.width ?? 0,
              data: [
                ...row(at('top')),
                ...main.map((group: FakeGroup): object => leaf(group, group.height)),
                ...row(at('bottom')),
              ],
            },
            ...column(at('right')),
          ],
        },
      },
      panels: Object.fromEntries(this.panels.map((panel: FakePanel) => [panel.id, {}])),
      floatingGroups: at('floating').map((group: FakeGroup): object => ({
        data: { id: group.id, views: group.panels.map((panel: FakePanel): string => panel.id) },
      })),
    } as unknown as SerializedDockview;
  }

  private move(panel: FakePanel, group: FakeGroup): void {
    panel.group.panels.splice(panel.group.panels.indexOf(panel), 1);
    group.panels.push(panel);
    panel.group = group;
    this.dropEmptyGroups();
  }

  private dropEmptyGroups(): void {
    this.groups = this.groups.filter((group: FakeGroup): boolean => group.panels.length > 0);
  }

  private sideFor(position: Position): GridSide {
    const { referenceGroup, direction } = position;
    if (referenceGroup === undefined || referenceGroup.side === 'main') {
      const side: GridSide | undefined = SIDE_OF[direction ?? ''];
      if (side === undefined) throw new Error(`no side for the direction "${direction}"`);
      return side;
    }
    return referenceGroup.side as GridSide;
  }

  private event(name: string): (listener: (event: unknown) => void) => { dispose(): void } {
    return (listener: (event: unknown) => void): { dispose(): void } => {
      const all: Set<(event: unknown) => void> = this.listeners.get(name) ?? new Set();
      this.listeners.set(name, all.add(listener));
      return { dispose: (): void => void all.delete(listener) };
    };
  }
}
