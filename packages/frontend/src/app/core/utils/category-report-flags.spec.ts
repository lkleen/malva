import type { CategoryRow } from '@malva/shared/contracts/categories';
import { skipsReports, isSkippedInReports } from './category-report-flags';

describe('category-report-flags', () => {
  describe('skipsReports', () => {
    it('returns true when skip_in_reports is true', () => {
      const category: CategoryRow = mockCategory({ skip_in_reports: true });
      expect(skipsReports(category)).toBe(true);
    });

    it('returns false when skip_in_reports is false', () => {
      const category: CategoryRow = mockCategory({ skip_in_reports: false });
      expect(skipsReports(category)).toBe(false);
    });
  });

  describe('isSkippedInReports', () => {
    it('returns true when the category itself skips reports', () => {
      const category: CategoryRow = mockCategory({ id: 1, skip_in_reports: true });
      const categoriesById: Map<number, CategoryRow> = new Map([[1, category]]);
      expect(isSkippedInReports(category, categoriesById)).toBe(true);
    });

    it('returns true when a parent skips reports', () => {
      const parent: CategoryRow = mockCategory({ id: 1, parent_id: null, skip_in_reports: true });
      const child: CategoryRow = mockCategory({ id: 2, parent_id: 1, skip_in_reports: false });
      const categoriesById: Map<number, CategoryRow> = new Map([
        [1, parent],
        [2, child],
      ]);
      expect(isSkippedInReports(child, categoriesById)).toBe(true);
    });

    it('returns true when a grandparent skips reports', () => {
      const grandparent: CategoryRow = mockCategory({
        id: 1,
        parent_id: null,
        skip_in_reports: true,
      });
      const parent: CategoryRow = mockCategory({ id: 2, parent_id: 1, skip_in_reports: false });
      const child: CategoryRow = mockCategory({ id: 3, parent_id: 2, skip_in_reports: false });
      const categoriesById: Map<number, CategoryRow> = new Map([
        [1, grandparent],
        [2, parent],
        [3, child],
      ]);
      expect(isSkippedInReports(child, categoriesById)).toBe(true);
    });

    it('returns false when neither the category nor ancestors skip reports', () => {
      const parent: CategoryRow = mockCategory({ id: 1, parent_id: null, skip_in_reports: false });
      const child: CategoryRow = mockCategory({ id: 2, parent_id: 1, skip_in_reports: false });
      const categoriesById: Map<number, CategoryRow> = new Map([
        [1, parent],
        [2, child],
      ]);
      expect(isSkippedInReports(child, categoriesById)).toBe(false);
    });

    it('returns false for a root category without the flag', () => {
      const category: CategoryRow = mockCategory({
        id: 1,
        parent_id: null,
        skip_in_reports: false,
      });
      const categoriesById: Map<number, CategoryRow> = new Map([[1, category]]);
      expect(isSkippedInReports(category, categoriesById)).toBe(false);
    });

    it('throws when a category is its own ancestor', () => {
      const category: CategoryRow = mockCategory({ id: 1, parent_id: 1, skip_in_reports: false });
      const categoriesById: Map<number, CategoryRow> = new Map([[1, category]]);
      expect(() => isSkippedInReports(category, categoriesById)).toThrowError(
        'category 1 is its own ancestor',
      );
    });

    it('caches results for repeated checks', () => {
      const parent: CategoryRow = mockCategory({ id: 1, parent_id: null, skip_in_reports: true });
      const child1: CategoryRow = mockCategory({ id: 2, parent_id: 1, skip_in_reports: false });
      const child2: CategoryRow = mockCategory({ id: 3, parent_id: 1, skip_in_reports: false });
      const categoriesById: Map<number, CategoryRow> = new Map([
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
    number: null,
    kind: null,
    pattern: null,
    is_regex: false,
    account_id: null,
    account_category: null,
    color: null,
    comment: null,
    skip_in_reports: false,
    ...overrides,
  };
}
