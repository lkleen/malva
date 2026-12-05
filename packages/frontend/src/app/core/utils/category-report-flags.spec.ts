import type { CategoryRow } from '@malva/shared/contracts/categories';
import { skipsReports, isSkippedInReports } from './category-report-flags';

describe('category-report-flags', () => {
  describe('skipsReports', () => {
    it('returns true when flag bit 1 is set', () => {
      const category: CategoryRow = mockCategory({ flags: 1 });
      expect(skipsReports(category)).toBe(true);
    });

    it('returns true when flag has bit 1 among other bits', () => {
      const category: CategoryRow = mockCategory({ flags: 3 }); // bits 0 and 1
      expect(skipsReports(category)).toBe(true);
    });

    it('returns false when flag bit 1 is not set', () => {
      const category: CategoryRow = mockCategory({ flags: 0 });
      expect(skipsReports(category)).toBe(false);
    });

    it('returns false when flags is null', () => {
      const category: CategoryRow = mockCategory({ flags: null });
      expect(skipsReports(category)).toBe(false);
    });

    it('returns false when other flag bits are set but not bit 1', () => {
      const category: CategoryRow = mockCategory({ flags: 2 }); // bit 1 only
      expect(skipsReports(category)).toBe(false);
    });
  });

  describe('isSkippedInReports', () => {
    it('returns true when the category itself skips reports', () => {
      const category: CategoryRow = mockCategory({ id: 1, flags: 1 });
      const categoriesById = new Map([[1, category]]);
      expect(isSkippedInReports(category, categoriesById)).toBe(true);
    });

    it('returns true when a parent skips reports', () => {
      const parent: CategoryRow = mockCategory({ id: 1, parent_id: null, flags: 1 });
      const child: CategoryRow = mockCategory({ id: 2, parent_id: 1, flags: 0 });
      const categoriesById = new Map([
        [1, parent],
        [2, child],
      ]);
      expect(isSkippedInReports(child, categoriesById)).toBe(true);
    });

    it('returns true when a grandparent skips reports', () => {
      const grandparent: CategoryRow = mockCategory({ id: 1, parent_id: null, flags: 1 });
      const parent: CategoryRow = mockCategory({ id: 2, parent_id: 1, flags: 0 });
      const child: CategoryRow = mockCategory({ id: 3, parent_id: 2, flags: 0 });
      const categoriesById = new Map([
        [1, grandparent],
        [2, parent],
        [3, child],
      ]);
      expect(isSkippedInReports(child, categoriesById)).toBe(true);
    });

    it('returns false when neither the category nor ancestors skip reports', () => {
      const parent: CategoryRow = mockCategory({ id: 1, parent_id: null, flags: 0 });
      const child: CategoryRow = mockCategory({ id: 2, parent_id: 1, flags: 0 });
      const categoriesById = new Map([
        [1, parent],
        [2, child],
      ]);
      expect(isSkippedInReports(child, categoriesById)).toBe(false);
    });

    it('returns false for a root category without the flag', () => {
      const category: CategoryRow = mockCategory({ id: 1, parent_id: null, flags: 0 });
      const categoriesById = new Map([[1, category]]);
      expect(isSkippedInReports(category, categoriesById)).toBe(false);
    });

    it('throws when a category is its own ancestor', () => {
      const category: CategoryRow = mockCategory({ id: 1, parent_id: 1, flags: 0 });
      const categoriesById = new Map([[1, category]]);
      expect(() => isSkippedInReports(category, categoriesById)).toThrowError(
        'category 1 is its own ancestor',
      );
    });

    it('caches results for repeated checks', () => {
      const parent: CategoryRow = mockCategory({ id: 1, parent_id: null, flags: 1 });
      const child1: CategoryRow = mockCategory({ id: 2, parent_id: 1, flags: 0 });
      const child2: CategoryRow = mockCategory({ id: 3, parent_id: 1, flags: 0 });
      const categoriesById = new Map([
        [1, parent],
        [2, child1],
        [3, child2],
      ]);
      expect(isSkippedInReports(child1, categoriesById)).toBe(true);
      expect(isSkippedInReports(child2, categoriesById)).toBe(true);
    });
  });
});

function mockCategory(overrides: Partial<CategoryRow> = {}): CategoryRow {
  return {
    id: 1,
    parent_id: null,
    name: 'Test Category',
    nummer: null,
    umsatztyp: 0,
    pattern: null,
    isregex: 0,
    konto_id: null,
    konto_kategorie: null,
    color: null,
    customcolor: null,
    kommentar: null,
    flags: null,
    ...overrides,
  };
}
