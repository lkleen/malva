import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LocaleService } from '../../core/services/locale.service';
import { DockingController, provideDocking } from './docking.controller';
import type { GridSide } from './docking-layout';
import { LAYOUT_STORAGE, SAVE_DELAY_MS } from './layout-persistence.service';
import { LAYOUT } from './testing/docking-layout-fixture';
import { FakeDockview, type FakeGroup, type FakePanel } from './testing/fake-dockview';

const KEY = 'malva.layout.transactions';

describe('DockingController', () => {
  let docking: DockingController;
  let dock: FakeDockview;
  let stored: Map<string, string>;

  beforeEach(() => {
    vi.useFakeTimers();
    stored = new Map();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideDocking(LAYOUT),
        {
          provide: LAYOUT_STORAGE,
          useValue: {
            getItem: (key: string): string | null => stored.get(key) ?? null,
            setItem: (key: string, value: string): void => void stored.set(key, value),
            removeItem: (key: string): void => void stored.delete(key),
          },
        },
      ],
    });
    docking = TestBed.inject(DockingController);
    dock = new FakeDockview();
    docking.narrow.set(false);
    docking.attach(dock.api);
  });

  afterEach(() => vi.useRealTimers());

  function panel(id: string): FakePanel {
    const found: FakePanel | undefined = dock.getPanel(id);
    if (!found) throw new Error(`panel "${id}" is not open`);
    return found;
  }

  function idsAt(side: FakeGroup['side']): string[][] {
    return dock.groups
      .filter((group: FakeGroup): boolean => group.side === side)
      .map((group: FakeGroup): string[] => group.panels.map((p: FakePanel): string => p.id));
  }

  function collapsed(): GridSide[] {
    return docking
      .sides()
      .filter((state) => state.collapsed)
      .map((state) => state.side);
  }

  it('builds the default arrangement around a locked main group without a header', () => {
    expect(idsAt('main')).toEqual([['table']]);
    expect(panel('table').group.hideHeader).toBe(true);
    expect(panel('table').group.locked).toBe(true);
    expect(idsAt('left')).toEqual([['accounts'], ['categories']]);
    expect(idsAt('right')).toEqual([['details']]);
    expect(idsAt('bottom')).toEqual([['history', 'list']]);
    expect([...docking.openPanels()].sort()).toEqual(LAYOUT.panels.map((p) => p.id).sort());
  });

  it('gives the panels their default sizes and brings the first tab to the front', () => {
    expect(panel('accounts').group.width).toBe(260);
    expect(panel('details').group.width).toBe(300);
    expect(panel('history').group.height).toBe(200);
    expect(panel('accounts').group.height).toBeLessThan(panel('categories').group.height);
    expect(dock.commands.at(-1)).toEqual(['setActive', 'history']);
  });

  it('closes a panel and opens it again where it belongs', () => {
    docking.togglePanel('details');
    expect(docking.openPanels().has('details')).toBe(false);
    expect(docking.sides().map((state) => state.side)).toEqual(['left', 'bottom']);

    docking.togglePanel('details');
    expect(idsAt('right')).toEqual([['details']]);
  });

  it('opens a panel next to nothing when the panel it shares its tabs with is closed', () => {
    docking.closePanel('history');
    docking.closePanel('list');
    docking.showPanel('list');
    expect(idsAt('bottom')).toEqual([['list']]);
    docking.showPanel('history');
    expect(idsAt('bottom')).toEqual([['list'], ['history']]);
  });

  it('brings an open panel to the front instead of opening it twice', () => {
    docking.showPanel('list');
    expect(dock.commands.at(-1)).toEqual(['setActive', 'list']);
    expect(dock.panels.filter((p: FakePanel) => p.id === 'list').length).toBe(1);
  });

  it('docks a panel at another side, below what is there, or with a size for that side', () => {
    docking.dock('categories', 'right');
    expect(idsAt('right')).toEqual([['details'], ['categories']]);

    docking.closePanel('history');
    docking.closePanel('list');
    docking.dock('categories', 'bottom');
    expect(idsAt('bottom')).toEqual([['categories']]);
    expect(panel('categories').group.height).toBe(210);
  });

  it('does nothing when the panel is alone at the end of that side already', () => {
    const before: FakeGroup = panel('details').group;
    docking.dock('details', 'right');
    expect(panel('details').group).toBe(before);
  });

  it('floats a panel and docks it again', () => {
    docking.float('details');
    expect(idsAt('floating')).toEqual([['details']]);
    expect(docking.sideOf(panel('details').group.id)).toBeUndefined();

    docking.dock('details', 'right');
    expect(idsAt('floating')).toEqual([]);
    expect(idsAt('right')).toEqual([['details']]);
  });

  it.each<[string, (id: string) => void]>([
    ['closed', (id) => docking.closePanel(id)],
    ['opened', (id) => docking.showPanel(id)],
    ['docked', (id) => docking.dock(id, 'left')],
    ['floated', (id) => docking.float(id)],
    ['maximised', (id) => docking.toggleMaximized(id)],
  ])('refuses the main panel to be %s', (_: string, command: (id: string) => void) => {
    expect(() => command('table')).toThrowError(/not a side panel/);
    expect(idsAt('main')).toEqual([['table']]);
  });

  it('hides a side and shows it with its sizes', () => {
    docking.toggleSide('left');
    expect(collapsed()).toEqual(['left']);
    expect(panel('accounts').group.visible).toBe(false);
    panel('accounts').group.width = 1;

    docking.toggleSide('left');
    expect(collapsed()).toEqual([]);
    expect(panel('accounts').group.width).toBe(260);
  });

  it('shows a hidden side when one of its panels is wanted', () => {
    docking.toggleSide('left');
    docking.showPanel('categories');
    expect(collapsed()).toEqual([]);
  });

  it('leaves the maximised state for a panel that would be behind it', () => {
    docking.toggleMaximized('details');
    expect(docking.maximized()).toBe(panel('details').group.id);
    docking.showPanel('details');
    expect(dock.hasMaximizedGroup()).toBe(true);

    docking.showPanel('accounts');
    expect(docking.maximized()).toBeNull();
  });

  it('gives the sides their size back after the user dragged or closed something', () => {
    panel('accounts').group.width = 999;
    dock.emit('mutate', { kind: 'remove', origin: 'user' });
    expect(panel('accounts').group.width).toBe(260);
  });

  it('gives a panel dragged to a free side the size it is meant for', () => {
    docking.closePanel('details');
    const group: FakeGroup = dock.addGroup({ direction: 'right' });
    panel('categories').api.moveTo({ group });
    group.width = 650;
    dock.emit('mutate', { kind: 'move', origin: 'user' });
    expect(group.width).toBe(260);
  });

  describe('saving', () => {
    function changeAndWait(): void {
      panel('details').group.width += 10;
      dock.emit('layout');
      vi.advanceTimersByTime(SAVE_DELAY_MS);
    }

    it('saves a change, but not the default', () => {
      dock.emit('layout');
      vi.advanceTimersByTime(SAVE_DELAY_MS);
      expect(stored.has(KEY)).toBe(false);
      changeAndWait();
      expect(stored.has(KEY)).toBe(true);
    });

    it('saves nothing while a side is hidden or a panel maximised', () => {
      docking.toggleSide('left');
      changeAndWait();
      docking.toggleSide('left');
      docking.toggleMaximized('details');
      changeAndWait();
      expect(stored.has(KEY)).toBe(false);
    });

    it('forgets the saved layout on reset and goes on saving afterwards', () => {
      changeAndWait();
      docking.closePanel('details');
      docking.reset();
      expect(stored.has(KEY)).toBe(false);
      expect(idsAt('right')).toEqual([['details']]);
      changeAndWait();
      expect(stored.has(KEY)).toBe(true);
    });

    it('saves a change made just before the view closes', () => {
      panel('details').group.width += 10;
      dock.emit('layout');
      docking.detach();
      expect(stored.has(KEY)).toBe(true);
      expect(docking.openPanels().size).toBe(0);
    });
  });

  it('translates the titles of open panels', () => {
    TestBed.tick();
    expect(panel('accounts').api.title).toBe('Accounts');
    TestBed.inject(LocaleService).locale.set('de');
    TestBed.tick();
    expect(panel('accounts').api.title).toBe('Konten');
  });

  it('shows one panel at a time on a narrow screen, without dockview', () => {
    docking.detach();
    docking.narrow.set(true);
    docking.togglePanel('accounts');
    docking.togglePanel('history');
    expect(docking.narrowPanel()?.id).toBe('history');
    expect([...docking.openPanels()]).toEqual(['history']);
    docking.togglePanel('history');
    expect(docking.narrowPanel()).toBeNull();
  });

  it('throws for a command before the host is ready', () => {
    docking.detach();
    expect(() => docking.reset()).toThrowError(/not ready/);
  });
});
