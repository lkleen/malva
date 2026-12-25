import type { SerializedDockview } from 'dockview-angular';
import { type GroupSize, groupsBySide, isUsableLayout, savedSizes } from './docking-grid';
import { LAYOUT } from './testing/docking-layout-fixture';

function leaf(id: string, views: string[], size = 100): object {
  const main: object = views.includes('table') ? { locked: true, hideHeader: true } : {};
  return { type: 'leaf', size, data: { id, views, ...main } };
}

function branch(size: number, ...data: object[]): object {
  return { type: 'branch', size, data };
}

function layout(root: object, extra: { ids: string[]; floating?: string[] }): SerializedDockview {
  return {
    grid: { root, orientation: 'HORIZONTAL', width: 1000, height: 800 },
    panels: Object.fromEntries([...extra.ids, ...(extra.floating ?? [])].map((id) => [id, {}])),
    ...(extra.floating ? { floatingGroups: [{ data: { id: 'f', views: extra.floating } }] } : {}),
  } as unknown as SerializedDockview;
}

/** left: accounts over categories; middle: main over history; right: details */
const NESTED: SerializedDockview = layout(
  branch(
    800,
    branch(200, leaf('1', ['accounts'], 300), leaf('2', ['categories'], 500)),
    branch(500, leaf('m', ['table'], 600), leaf('3', ['history'], 200)),
    leaf('4', ['details'], 300),
  ),
  { ids: ['accounts', 'categories', 'table', 'history', 'details'] },
);

describe('groupsBySide', () => {
  it('finds the groups on every side of a nested main panel', () => {
    expect(groupsBySide(NESTED, 'table')).toEqual({
      left: ['1', '2'],
      right: ['4'],
      top: [],
      bottom: ['3'],
    });
  });

  it('starts with top and bottom when the outermost split is vertical', () => {
    const vertical = layout(branch(1000, leaf('1', ['history']), leaf('m', ['table'])), {
      ids: ['history', 'table'],
    });
    (vertical.grid as { orientation: string }).orientation = 'VERTICAL';
    expect(groupsBySide(vertical, 'table').top).toEqual(['1']);
  });

  it('leaves out placeholders without panels', () => {
    const saved = layout(branch(800, leaf('1', []), leaf('m', ['table'])), { ids: ['table'] });
    expect(groupsBySide(saved, 'table').left).toEqual([]);
  });

  it('throws without a main panel', () => {
    const saved = layout(branch(800, leaf('1', ['details'])), { ids: ['details'] });
    expect(() => groupsBySide(saved, 'table')).toThrowError(/no main panel/);
  });
});

describe('savedSizes', () => {
  const sizes = (now: GroupSize): Record<string, GroupSize> =>
    Object.fromEntries(savedSizes({ saved: NESTED, mainPanel: 'table', now }));

  it('reads width and height of every side group from the nested splits', () => {
    expect(sizes({ width: 1000, height: 800 })).toEqual({
      'left/1': { width: 200, height: 300 },
      'left/2': { width: 200, height: 500 },
      'right/4': { width: 300, height: 800 },
      'bottom/3': { width: 500, height: 200 },
    });
  });

  it('scales them to the size of the view', () => {
    expect(sizes({ width: 2000, height: 400 })['left/1']).toEqual({ width: 400, height: 150 });
  });
});

describe('isUsableLayout', () => {
  const changed = (change: (copy: Record<string, never>) => void): unknown => {
    const copy = structuredClone(NESTED) as unknown as Record<string, never>;
    change(copy);
    return copy;
  };

  it('accepts a layout of the view, with floating and closed panels', () => {
    expect(isUsableLayout(NESTED, LAYOUT)).toBe(true);
    const floating = layout(branch(800, leaf('m', ['table'])), {
      ids: ['table'],
      floating: ['details'],
    });
    expect(isUsableLayout(floating, LAYOUT)).toBe(true);
  });

  it.each([null, 'text', [], {}, { grid: {}, panels: {} }, { grid: { root: null }, panels: {} }])(
    'rejects %j',
    (value: unknown) => {
      expect(isUsableLayout(value, LAYOUT)).toBe(false);
    },
  );

  it.each<[string, SerializedDockview]>([
    ['no main panel', layout(branch(800, leaf('1', ['details'])), { ids: ['details'] })],
    [
      'the main panel floating',
      layout(branch(800, leaf('1', ['details'])), { ids: ['details'], floating: ['table'] }),
    ],
    [
      'the main panel twice',
      layout(branch(800, leaf('m', ['table']), leaf('n', ['table'])), { ids: ['table'] }),
    ],
    [
      'another panel in the main group',
      layout(branch(800, leaf('m', ['table', 'details'])), { ids: ['table', 'details'] }),
    ],
    [
      'a panel the view does not have',
      layout(branch(800, leaf('m', ['table']), leaf('1', ['old'])), { ids: ['table', 'old'] }),
    ],
    [
      'a panel in two places',
      layout(branch(800, leaf('m', ['table']), leaf('1', ['details'])), {
        ids: ['table', 'details'],
        floating: ['details'],
      }),
    ],
    [
      'a panel without its state',
      layout(branch(800, leaf('m', ['table']), leaf('1', ['details'])), { ids: ['table'] }),
    ],
  ])('rejects a layout with %s', (_: string, value: SerializedDockview) => {
    expect(isUsableLayout(value, LAYOUT)).toBe(false);
  });

  it('rejects a maximised layout and a main group that is not locked', () => {
    expect(
      isUsableLayout(
        changed((copy) => Object.assign(copy['grid'], { maximizedNode: { location: [0] } })),
        LAYOUT,
      ),
    ).toBe(false);
    const unlocked: unknown = JSON.parse(
      JSON.stringify(NESTED).replace('"locked":true', '"locked":false'),
    );
    expect(isUsableLayout(unlocked, LAYOUT)).toBe(false);
  });
});
