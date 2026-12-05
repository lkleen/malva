import { toCssColor } from './category-color';

describe('toCssColor', () => {
  it('returns null when color is null', () => {
    expect(toCssColor({ color: null })).toBe(null);
  });

  it('returns the hex color unchanged', () => {
    expect(toCssColor({ color: '#A1b2C3' })).toBe('#A1b2C3');
    expect(toCssColor({ color: '#000000' })).toBe('#000000');
    expect(toCssColor({ color: '#ffffff' })).toBe('#ffffff');
  });
});
