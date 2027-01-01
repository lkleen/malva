import {
  Injectable,
  type Provider,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import type {
  DockviewApi,
  DockviewGroupPanel,
  DockviewIDisposable,
  DockviewLayoutMutationEvent,
  IDockviewPanel,
} from 'dockview-angular';
import { TranslationService } from '../../core/services/translation.service';
import {
  type DockingContext,
  addSidePanel,
  createDefaultLayout,
  dockPanel,
  measureGroups,
  requireGroup,
  requirePanel,
  settleSizes,
  restoreSizes,
  sideGroups,
} from './docking-arrangement';
import type { GroupSizes, GroupsBySide } from './docking-grid';
import {
  DOCKING_LAYOUT,
  GRID_SIDES,
  type DockSide,
  type DockingLayout,
  type DockingPanel,
  type GridSide,
  sidePanelOf,
} from './docking-layout';
import { LayoutPersistenceService } from './layout-persistence.service';

const FLOATING_SIZE = { width: 340, height: 380 } as const;

/** A side of the main panel that has panels. */
export interface SideState {
  readonly side: GridSide;
  readonly collapsed: boolean;
}

/**
 * The panels of one docked view: which are open, and everything a user or a feature can do with
 * them. Provided by the view through {@link provideDocking}, so that its toolbar, its panels and the
 * `<app-docking-host>` that shows them share it. The code in this folder is the only one that
 * touches dockview.
 *
 * On a narrow screen there is no docking: the host shows the main panel, or one side panel over it.
 */
@Injectable()
export class DockingController {
  readonly layout: DockingLayout = inject(DOCKING_LAYOUT);
  private readonly persistence = inject(LayoutPersistenceService);
  private readonly i18n = inject(TranslationService);

  private api: DockviewApi | null = null;
  private subscriptions: readonly DockviewIDisposable[] = [];
  private stopSaving: (() => void) | null = null;
  /** The last known size of every group, also of those that are hidden now. */
  private sizes: GroupSizes = new Map();

  private readonly open = signal<ReadonlySet<string>>(new Set());
  private readonly sideStates = signal<readonly SideState[]>([]);
  private readonly maximizedGroup = signal<string | null>(null);
  private readonly changes = signal<number>(0);
  private readonly attached = signal<boolean>(false);

  /** `null` until the host has measured itself. */
  readonly narrow = signal<boolean | null>(null);
  /** The side panel shown over the main panel on a narrow screen. */
  readonly narrowPanel = signal<DockingPanel | null>(null);

  /** Whether panels can be shown by command: docked, or on a narrow screen without a dock. */
  readonly ready = computed<boolean>(
    () => this.narrow() === true || (this.narrow() === false && this.attached()),
  );

  readonly sides = this.sideStates.asReadonly();
  /** The id of the group that fills the view, if any. */
  readonly maximized = this.maximizedGroup.asReadonly();
  /** Bumped after every change of the arrangement or its sizes. */
  readonly revision = this.changes.asReadonly();

  readonly openPanels = computed<ReadonlySet<string>>(() => {
    if (!this.narrow()) return this.open();
    const panel: DockingPanel | null = this.narrowPanel();
    return new Set<string>(panel === null ? [] : [panel.id]);
  });

  constructor() {
    // dockview keeps the title it was given and does not ask again.
    effect((): void => {
      const titles: ReadonlyMap<string, string> = new Map<string, string>(
        [this.layout.main, ...this.layout.panels].map((panel): [string, string] => [
          panel.id,
          this.i18n.t(panel.titleKey),
        ]),
      );
      untracked((): void => this.applyTitles(titles));
    });
  }

  /** Takes over an empty dockview that has its real size: the saved arrangement, or the default. */
  attach(api: DockviewApi): void {
    if (this.api !== null) throw new Error('the docking host is attached already');
    this.api = api;
    if (!this.persistence.restore(api, this.layout)) createDefaultLayout(this.context());
    this.applyTitles(
      new Map<string, string>(
        api.panels.map((panel: IDockviewPanel): [string, string] => [
          panel.id,
          this.titleOf(panel.id),
        ]),
      ),
    );
    this.subscriptions = [
      api.onDidLayoutChange((): void => this.refresh()),
      api.onDidMaximizedGroupChange((): void => this.refresh()),
      api.onDidMutateLayout((event: DockviewLayoutMutationEvent): void => {
        if (event.origin !== 'user' || api.hasMaximizedGroup()) return;
        settleSizes(this.context(), this.sizes);
      }),
    ];
    // From here on only: the default is not a choice of the user.
    this.startSaving();
    this.refresh();
    this.attached.set(true);
  }

  /** The host is about to destroy its dockview. */
  detach(): void {
    this.attached.set(false);
    this.stopSaving?.();
    this.stopSaving = null;
    for (const subscription of this.subscriptions) subscription.dispose();
    this.subscriptions = [];
    this.api = null;
    this.sizes = new Map();
    this.open.set(new Set());
    this.sideStates.set([]);
    this.maximizedGroup.set(null);
  }

  togglePanel(id: string): void {
    if (this.openPanels().has(id)) this.closePanel(id);
    else this.showPanel(id);
  }

  /** Opens the panel if necessary and brings it to the front, wherever it is. */
  showPanel(id: string): void {
    const panel: DockingPanel = sidePanelOf(this.layout, id);
    if (this.narrow()) {
      this.narrowPanel.set(panel);
      return;
    }
    const api: DockviewApi = this.live();
    const existing: IDockviewPanel | undefined = api.getPanel(id);
    if (api.hasMaximizedGroup() && existing?.group.id !== this.maximizedGroup()) {
      api.exitMaximizedGroup();
    }
    if (existing) {
      const side: GridSide | undefined = this.sideOf(existing.group.id);
      if (side !== undefined) this.expand(side);
      existing.api.setActive();
    } else {
      this.expand(panel.side);
      this.keepingSizes((): void => {
        addSidePanel(this.context(), panel);
      });
    }
    this.refresh();
  }

  closePanel(id: string): void {
    sidePanelOf(this.layout, id);
    if (this.narrow()) {
      this.narrowPanel.set(null);
      return;
    }
    const api: DockviewApi = this.live();
    if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
    this.keepingSizes((): void => api.removePanel(requirePanel(api, id)));
    this.refresh();
  }

  /** Docks the panel at a side of the main panel, also out of a floating window. */
  dock(id: string, side: DockSide): void {
    sidePanelOf(this.layout, id);
    const api: DockviewApi = this.live();
    if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
    this.expand(side);
    this.keepingSizes((): void => dockPanel(this.context(), id, side));
    this.refresh();
  }

  /** Lets the panel float above the others, in the middle of the view. */
  float(id: string): void {
    sidePanelOf(this.layout, id);
    const api: DockviewApi = this.live();
    if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
    const { width, height } = FLOATING_SIZE;
    this.keepingSizes((): void =>
      api.addFloatingGroup(requirePanel(api, id), {
        width,
        height,
        x: Math.max(0, Math.round((api.width - width) / 2)),
        y: Math.max(0, Math.round((api.height - height) / 3)),
      }),
    );
    this.refresh();
  }

  /** Lets the panel's group fill the view, or gives the others their place back. */
  toggleMaximized(id: string): void {
    sidePanelOf(this.layout, id);
    const api: DockviewApi = this.live();
    if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
    else api.maximizeGroup(requirePanel(api, id));
    this.refresh();
  }

  toggleSide(side: GridSide): void {
    const state: SideState | undefined = this.sideStates().find((s) => s.side === side);
    if (!state) throw new Error(`there are no panels at the side "${side}"`);
    if (state.collapsed) this.expand(side);
    else this.collapse(side);
    this.refresh();
  }

  /** Back to the view's default arrangement; the saved one is forgotten. */
  reset(): void {
    const api: DockviewApi = this.live();
    this.stopSaving?.();
    if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
    api.clear();
    this.sizes = new Map();
    createDefaultLayout(this.context());
    this.persistence.reset(this.layout);
    this.startSaving();
    this.refresh();
  }

  /**
   * Puts the focus on the panel's tab, or on the main panel when the panel was closed. For commands
   * given by keyboard: they remove the button that had the focus.
   */
  focusPanel(id: string): void {
    const api: DockviewApi = this.live();
    const panel: IDockviewPanel | undefined = api.getPanel(id);
    if (!panel) {
      requirePanel(api, this.layout.main.id).group.element.focus();
      return;
    }
    const tab: HTMLElement | null = panel.group.element.querySelector<HTMLElement>(
      `.dv-tab[data-tab-panel-id="${id}"]`,
    );
    if (tab === null) throw new Error(`the panel "${id}" has no tab`);
    tab.focus();
  }

  /** The side at which the group is docked; `undefined` while it floats. */
  sideOf(groupId: string): GridSide | undefined {
    const groups: GroupsBySide = sideGroups(this.live(), this.layout);
    return GRID_SIDES.find((side: GridSide): boolean => groups[side].includes(groupId));
  }

  titleOf(id: string): string {
    return this.i18n.t(
      id === this.layout.main.id
        ? this.layout.main.titleKey
        : sidePanelOf(this.layout, id).titleKey,
    );
  }

  private collapse(side: GridSide): void {
    const api: DockviewApi = this.live();
    this.sizes = new Map([...this.sizes, ...measureGroups(api, this.layout)]);
    this.setSideVisible(side, false);
    restoreSizes(api, this.layout, this.sizes);
  }

  private expand(side: GridSide): void {
    const api: DockviewApi = this.live();
    if (!this.isCollapsed(side)) return;
    // The other sides as they are now, the hidden one as it was.
    this.sizes = new Map([...this.sizes, ...measureGroups(api, this.layout)]);
    this.setSideVisible(side, true);
    restoreSizes(api, this.layout, this.sizes);
  }

  private setSideVisible(side: GridSide, visible: boolean): void {
    const api: DockviewApi = this.live();
    for (const id of sideGroups(api, this.layout)[side]) {
      requireGroup(api, id).api.setVisible(visible);
    }
  }

  private isCollapsed(side: GridSide): boolean {
    const api: DockviewApi = this.live();
    const groups: readonly string[] = sideGroups(api, this.layout)[side];
    return (
      groups.length > 0 &&
      groups.every((id: string): boolean => !requireGroup(api, id).api.isVisible)
    );
  }

  /** Changes the arrangement; the sides that stay keep their size. */
  private keepingSizes(change: () => void): void {
    const api: DockviewApi = this.live();
    const before: GroupSizes = measureGroups(api, this.layout);
    change();
    restoreSizes(api, this.layout, before);
  }

  private refresh(): void {
    const api: DockviewApi = this.live();
    const maximized: DockviewGroupPanel | undefined = api.hasMaximizedGroup()
      ? api.groups.find((group: DockviewGroupPanel): boolean => group.api.isMaximized())
      : undefined;
    this.maximizedGroup.set(maximized?.id ?? null);
    this.open.set(
      new Set<string>(
        api.panels
          .map((panel: IDockviewPanel): string => panel.id)
          .filter((id: string): boolean => id !== this.layout.main.id),
      ),
    );
    if (maximized === undefined) {
      this.sizes = new Map([...this.sizes, ...measureGroups(api, this.layout)]);
      const groups: GroupsBySide = sideGroups(api, this.layout);
      this.sideStates.set(
        GRID_SIDES.filter((side: GridSide): boolean => groups[side].length > 0).map(
          (side: GridSide): SideState => ({ side, collapsed: this.isCollapsed(side) }),
        ),
      );
    }
    this.changes.update((count: number): number => count + 1);
  }

  private startSaving(): void {
    const api: DockviewApi = this.live();
    // A collapsed or maximised layout is a passing state, and its sizes are not the user's.
    this.stopSaving = this.persistence.watch(
      api,
      this.layout,
      (): boolean =>
        !api.hasMaximizedGroup() &&
        GRID_SIDES.every((side: GridSide): boolean => !this.isCollapsed(side)),
    );
  }

  private applyTitles(titles: ReadonlyMap<string, string>): void {
    for (const panel of this.api?.panels ?? []) {
      const title: string | undefined = titles.get(panel.id);
      if (title === undefined) throw new Error(`no title for the panel "${panel.id}"`);
      if (panel.api.title !== title) panel.api.setTitle(title);
    }
  }

  private context(): DockingContext {
    return {
      api: this.live(),
      layout: this.layout,
      title: (panel: Pick<DockingPanel, 'titleKey'>): string => this.i18n.t(panel.titleKey),
    };
  }

  private live(): DockviewApi {
    if (this.api === null) throw new Error('the docking host is not ready');
    return this.api;
  }
}

/** For the `providers` of a docked view's component. */
export function provideDocking(layout: DockingLayout): Provider[] {
  return [{ provide: DOCKING_LAYOUT, useValue: layout }, DockingController];
}
