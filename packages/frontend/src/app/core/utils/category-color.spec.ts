import { categoryColors } from './category-color';
import { categoryRow } from './testing/category-row-fixture';

describe('categoryColors', () => {
  it('takes the own colour, else the one of the nearest ancestor', () => {
    const colors: ReadonlyMap<number, string> = categoryColors([
      categoryRow({ id: 3, parent_id: 2, color: null }),
      categoryRow({ id: 1, color: '#111111' }),
      categoryRow({ id: 2, parent_id: 1, color: null }),
      categoryRow({ id: 4, parent_id: 2, color: '#444444' }),
      categoryRow({ id: 5, parent_id: 4, color: null }),
    ]);
    expect(Object.fromEntries(colors)).toEqual({
      1: '#111111',
      2: '#111111',
      3: '#111111',
      4: '#444444',
      5: '#444444',
    });
  });

  it('has no entry without any colour, or when the parent is gone', () => {
    expect(
      categoryColors([categoryRow({ id: 1 }), categoryRow({ id: 2, parent_id: 99 })]).size,
    ).toBe(0);
  });

  it('refuses a cycle', () => {
    expect(() =>
      categoryColors([categoryRow({ id: 1, parent_id: 2 }), categoryRow({ id: 2, parent_id: 1 })]),
    ).toThrow('its own ancestor');
  });
});
