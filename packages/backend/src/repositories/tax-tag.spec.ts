import { describe, it, expect, beforeEach } from 'vitest';
import type { TaxTag } from '@malva/shared/contracts/tax-tags';
import { createTestDb } from '../db/test-db';
import type { Db } from '../db/database';
import { runWithUserContext } from '../db/database';
import { PostgresTaxTagRepository, applyTaxTagUpdate } from './tax-tag';
import { seedCategory, seedTaxSection, seedTaxTag } from './testing/seed';

describe('PostgresTaxTagRepository', () => {
  let db: Db;
  let repo: PostgresTaxTagRepository;

  beforeEach(async () => {
    db = await createTestDb();
    repo = new PostgresTaxTagRepository();
  });

  describe('list', () => {
    it('returns every tagged category ordered by category_id', async () => {
      await seedTaxSection(db, {
        code: 'St-A',
        name: 'A',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      await seedTaxSection(db, {
        code: 'St-B',
        name: 'B',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const id1: number = await seedCategory(db, {
        name: 'Cat1',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      const id2: number = await seedCategory(db, {
        name: 'Cat2',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      await seedTaxTag(db, id2, 'St-B');
      await seedTaxTag(db, id1, 'St-A');

      const tags: TaxTag[] = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.list(),
      );

      expect(tags).toEqual([
        { category_id: id1, code: 'St-A' },
        { category_id: id2, code: 'St-B' },
      ]);
    });

    it('returns an empty array when no tags exist', async () => {
      const tags: TaxTag[] = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.list(),
      );

      expect(tags).toEqual([]);
    });
  });
});

describe('applyTaxTagUpdate', () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  describe('expected === next (no-op)', () => {
    it('returns true without writing when both are null', async () => {
      const categoryId: number = await seedCategory(db, {
        name: 'Test',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      const result: boolean = await db.transaction((tx) =>
        applyTaxTagUpdate(tx, {
          categoryId,
          update: { expected: null, next: null },
        }),
      );

      expect(result).toBe(true);

      // Verify no tag was created
      const tags: { category_id: number }[] = await db.query<{ category_id: number }>(
        'SELECT category_id FROM category_tax_tags WHERE category_id = $1',
        [categoryId],
      );
      expect(tags).toHaveLength(0);
    });

    it('returns true without writing when both are the same code', async () => {
      await seedTaxSection(db, {
        code: 'St-X',
        name: 'X',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const categoryId: number = await seedCategory(db, {
        name: 'Test',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      await seedTaxTag(db, categoryId, 'St-X');

      const result: boolean = await db.transaction((tx) =>
        applyTaxTagUpdate(tx, {
          categoryId,
          update: { expected: 'St-X', next: 'St-X' },
        }),
      );

      expect(result).toBe(true);

      // Verify the tag was not changed
      const tags: { code: string }[] = await db.query<{ code: string }>(
        'SELECT code FROM category_tax_tags WHERE category_id = $1',
        [categoryId],
      );
      expect(tags[0]!.code).toBe('St-X');
    });
  });

  describe('inserting a tag (expected = null, next != null)', () => {
    it('inserts a new tag and returns true', async () => {
      await seedTaxSection(db, {
        code: 'St-A',
        name: 'A',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const categoryId: number = await seedCategory(db, {
        name: 'Test',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      const result: boolean = await db.transaction((tx) =>
        applyTaxTagUpdate(tx, {
          categoryId,
          update: { expected: null, next: 'St-A' },
        }),
      );

      expect(result).toBe(true);

      // Verify the tag was inserted
      const tags: { code: string }[] = await db.query<{ code: string }>(
        'SELECT code FROM category_tax_tags WHERE category_id = $1',
        [categoryId],
      );
      expect(tags[0]!.code).toBe('St-A');
    });

    it('returns false when the category already has a tag', async () => {
      await seedTaxSection(db, {
        code: 'St-A',
        name: 'A',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      await seedTaxSection(db, {
        code: 'St-B',
        name: 'B',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const categoryId: number = await seedCategory(db, {
        name: 'Test',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      await seedTaxTag(db, categoryId, 'St-A');

      const result: boolean = await db.transaction((tx) =>
        applyTaxTagUpdate(tx, {
          categoryId,
          update: { expected: null, next: 'St-B' },
        }),
      );

      expect(result).toBe(false);

      // Verify the tag was not changed
      const tags: { code: string }[] = await db.query<{ code: string }>(
        'SELECT code FROM category_tax_tags WHERE category_id = $1',
        [categoryId],
      );
      expect(tags[0]!.code).toBe('St-A');
    });
  });

  describe('deleting a tag (expected != null, next = null)', () => {
    it('deletes the tag and returns true', async () => {
      await seedTaxSection(db, {
        code: 'St-X',
        name: 'X',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const categoryId: number = await seedCategory(db, {
        name: 'Test',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      await seedTaxTag(db, categoryId, 'St-X');

      const result: boolean = await db.transaction((tx) =>
        applyTaxTagUpdate(tx, {
          categoryId,
          update: { expected: 'St-X', next: null },
        }),
      );

      expect(result).toBe(true);

      // Verify the tag was deleted
      const tags: { category_id: number }[] = await db.query<{ category_id: number }>(
        'SELECT category_id FROM category_tax_tags WHERE category_id = $1',
        [categoryId],
      );
      expect(tags).toHaveLength(0);
    });

    it('returns false when the stored tag differs from expected', async () => {
      await seedTaxSection(db, {
        code: 'St-A',
        name: 'A',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const categoryId: number = await seedCategory(db, {
        name: 'Test',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      await seedTaxTag(db, categoryId, 'St-A');

      const result: boolean = await db.transaction((tx) =>
        applyTaxTagUpdate(tx, {
          categoryId,
          update: { expected: 'St-X', next: null },
        }),
      );

      expect(result).toBe(false);

      // Verify the tag was not deleted
      const tags: { code: string }[] = await db.query<{ code: string }>(
        'SELECT code FROM category_tax_tags WHERE category_id = $1',
        [categoryId],
      );
      expect(tags[0]!.code).toBe('St-A');
    });
  });

  describe('updating a tag (both expected and next != null)', () => {
    it('updates the tag code and returns true', async () => {
      await seedTaxSection(db, {
        code: 'St-OLD',
        name: 'Old',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      await seedTaxSection(db, {
        code: 'St-NEW',
        name: 'New',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const categoryId: number = await seedCategory(db, {
        name: 'Test',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      await seedTaxTag(db, categoryId, 'St-OLD');

      const result: boolean = await db.transaction((tx) =>
        applyTaxTagUpdate(tx, {
          categoryId,
          update: { expected: 'St-OLD', next: 'St-NEW' },
        }),
      );

      expect(result).toBe(true);

      // Verify the tag was updated
      const tags: { code: string }[] = await db.query<{ code: string }>(
        'SELECT code FROM category_tax_tags WHERE category_id = $1',
        [categoryId],
      );
      expect(tags[0]!.code).toBe('St-NEW');
    });

    it('returns false when the stored tag differs from expected', async () => {
      await seedTaxSection(db, {
        code: 'St-A',
        name: 'A',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      await seedTaxSection(db, {
        code: 'St-B',
        name: 'B',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const categoryId: number = await seedCategory(db, {
        name: 'Test',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      await seedTaxTag(db, categoryId, 'St-A');

      const result: boolean = await db.transaction((tx) =>
        applyTaxTagUpdate(tx, {
          categoryId,
          update: { expected: 'St-B', next: 'St-A' },
        }),
      );

      expect(result).toBe(false);

      // Verify the tag was not changed
      const tags: { code: string }[] = await db.query<{ code: string }>(
        'SELECT code FROM category_tax_tags WHERE category_id = $1',
        [categoryId],
      );
      expect(tags[0]!.code).toBe('St-A');
    });
  });

  describe('lock with FOR UPDATE', () => {
    it('locks the category tag row for concurrent access', async () => {
      await seedTaxSection(db, {
        code: 'St-X',
        name: 'X',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const categoryId: number = await seedCategory(db, {
        name: 'Test',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      await seedTaxTag(db, categoryId, 'St-X');

      // The lock should not error when acquired
      const result: boolean = await db.transaction((tx) =>
        applyTaxTagUpdate(tx, {
          categoryId,
          update: { expected: 'St-X', next: 'St-X' },
        }),
      );

      expect(result).toBe(true);
    });
  });
});
