import { describe, it, expect, beforeEach } from 'vitest';
import type { TaxSection } from '@malva/shared/contracts/tax-tags';
import { createTestDb } from '../db/test-db';
import type { Db } from '../db/database';
import { runWithUserContext } from '../db/database';
import { PostgresTaxSectionRepository } from './tax-section';
import { seedCategory, seedTaxSection, seedTaxTag } from './testing/seed';
import { DuplicateKeyError, StillReferencedError } from './repository-errors';

describe('PostgresTaxSectionRepository', () => {
  let db: Db;
  let repo: PostgresTaxSectionRepository;

  beforeEach(async () => {
    db = await createTestDb();
    repo = new PostgresTaxSectionRepository();
  });

  describe('list', () => {
    it('returns every section except St-0, ordered by code', async () => {
      // The migration seeds defaults including St-0
      await seedTaxSection(db, {
        code: 'St-Z',
        name: 'Zulu',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      await seedTaxSection(db, {
        code: 'St-A',
        name: 'Alpha',
        form: 'Form A',
        belongs: 'B',
        excludes: 'E',
        receipts: 'R',
        note: 'N',
      });

      const sections: TaxSection[] = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.list(),
      );

      // Should not include St-0
      expect(sections.every((s) => s.code !== 'St-0')).toBe(true);

      // Should include our custom sections in order
      const customSections: TaxSection[] = sections.filter(
        (s) => s.code === 'St-A' || s.code === 'St-Z',
      );
      expect(customSections).toHaveLength(2);
      expect(customSections[0]!.code).toBe('St-A');
      expect(customSections[1]!.code).toBe('St-Z');

      // Check all columns
      expect(customSections[0]).toEqual({
        code: 'St-A',
        name: 'Alpha',
        form: 'Form A',
        belongs: 'B',
        excludes: 'E',
        receipts: 'R',
        note: 'N',
      });
    });
  });

  describe('create', () => {
    it('inserts a new section with all columns', async () => {
      await runWithUserContext({ user: 'test', database: db }, () =>
        repo.create({
          code: 'St-TEST',
          name: 'Test Section',
          form: 'Test Form',
          belongs: 'Test belongs',
          excludes: 'Test excludes',
          receipts: 'Test receipts',
          note: 'Test note',
        }),
      );

      const rows: { code: string; name: string; form: string | null }[] = await db.query<{
        code: string;
        name: string;
        form: string | null;
      }>('SELECT code, name, form FROM tax_sections WHERE code = $1', ['St-TEST']);

      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual({
        code: 'St-TEST',
        name: 'Test Section',
        form: 'Test Form',
      });
    });

    it('throws DuplicateKeyError when the code already exists', async () => {
      await seedTaxSection(db, {
        code: 'St-X',
        name: 'X',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const promise: Promise<void> = runWithUserContext({ user: 'test', database: db }, () =>
        repo.create({
          code: 'St-X',
          name: 'Duplicate',
          form: null,
          belongs: null,
          excludes: null,
          receipts: null,
          note: null,
        }),
      );

      await expect(promise).rejects.toThrow(DuplicateKeyError);
    });
  });

  describe('update', () => {
    it('updates a section when expected values match', async () => {
      await seedTaxSection(db, {
        code: 'St-OLD',
        name: 'Old Name',
        form: null,
        belongs: 'old belongs',
        excludes: null,
        receipts: null,
        note: null,
      });

      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update('St-OLD', {
          expected: {
            code: 'St-OLD',
            name: 'Old Name',
            form: null,
            belongs: 'old belongs',
            excludes: null,
            receipts: null,
            note: null,
          },
          next: {
            code: 'St-OLD',
            name: 'New Name',
            form: 'Form X',
            belongs: 'new belongs',
            excludes: 'new excludes',
            receipts: 'new receipts',
            note: 'new note',
          },
        }),
      );

      expect(result).toBe('updated');

      // Verify the changes
      const rows: { name: string; form: string; belongs: string }[] = await db.query<{
        name: string;
        form: string;
        belongs: string;
      }>('SELECT name, form, belongs FROM tax_sections WHERE code = $1', ['St-OLD']);
      expect(rows[0]).toEqual({
        name: 'New Name',
        form: 'Form X',
        belongs: 'new belongs',
      });
    });

    it('renames the code and cascades to tax tags via ON UPDATE CASCADE', async () => {
      await seedTaxSection(db, {
        code: 'St-OLD',
        name: 'Test',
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

      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update('St-OLD', {
          expected: {
            code: 'St-OLD',
            name: 'Test',
            form: null,
            belongs: null,
            excludes: null,
            receipts: null,
            note: null,
          },
          next: {
            code: 'St-NEW',
            name: 'Test',
            form: null,
            belongs: null,
            excludes: null,
            receipts: null,
            note: null,
          },
        }),
      );

      expect(result).toBe('updated');

      // Verify the section was renamed
      const sections: { code: string }[] = await db.query<{ code: string }>(
        'SELECT code FROM tax_sections WHERE code = $1',
        ['St-NEW'],
      );
      expect(sections).toHaveLength(1);

      // Verify the tag was cascaded
      const tags: { code: string }[] = await db.query<{ code: string }>(
        'SELECT code FROM category_tax_tags WHERE category_id = $1',
        [categoryId],
      );
      expect(tags[0]!.code).toBe('St-NEW');
    });

    it('returns conflict when expected values do not match', async () => {
      await seedTaxSection(db, {
        code: 'St-X',
        name: 'Actual',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update('St-X', {
          expected: {
            code: 'St-X',
            name: 'Stale',
            form: null,
            belongs: null,
            excludes: null,
            receipts: null,
            note: null,
          },
          next: {
            code: 'St-X',
            name: 'New',
            form: null,
            belongs: null,
            excludes: null,
            receipts: null,
            note: null,
          },
        }),
      );

      expect(result).toBe('conflict');
    });

    it('returns not-found when the section does not exist', async () => {
      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update('St-GHOST', {
          expected: {
            code: 'St-GHOST',
            name: 'Ghost',
            form: null,
            belongs: null,
            excludes: null,
            receipts: null,
            note: null,
          },
          next: {
            code: 'St-GHOST',
            name: 'Ghost',
            form: null,
            belongs: null,
            excludes: null,
            receipts: null,
            note: null,
          },
        }),
      );

      expect(result).toBe('not-found');
    });

    it('returns duplicate when renaming to an existing code', async () => {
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

      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update('St-A', {
          expected: {
            code: 'St-A',
            name: 'A',
            form: null,
            belongs: null,
            excludes: null,
            receipts: null,
            note: null,
          },
          next: {
            code: 'St-B',
            name: 'A',
            form: null,
            belongs: null,
            excludes: null,
            receipts: null,
            note: null,
          },
        }),
      );

      expect(result).toBe('duplicate');
    });

    it('handles NULL comparison correctly with IS NOT DISTINCT FROM', async () => {
      await seedTaxSection(db, {
        code: 'St-X',
        name: 'X',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const result: string = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update('St-X', {
          expected: {
            code: 'St-X',
            name: 'X',
            form: null,
            belongs: null,
            excludes: null,
            receipts: null,
            note: null,
          },
          next: {
            code: 'St-X',
            name: 'X',
            form: 'now set',
            belongs: null,
            excludes: null,
            receipts: null,
            note: null,
          },
        }),
      );

      expect(result).toBe('updated');
    });
  });

  describe('delete', () => {
    it('deletes a section and returns deleted', async () => {
      await seedTaxSection(db, {
        code: 'St-DEL',
        name: 'To Delete',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const result: 'deleted' | 'not-found' = await runWithUserContext(
        { user: 'test', database: db },
        () => repo.delete('St-DEL'),
      );

      expect(result).toBe('deleted');

      // Verify it's gone
      const rows: { code: string }[] = await db.query<{ code: string }>(
        'SELECT code FROM tax_sections WHERE code = $1',
        ['St-DEL'],
      );
      expect(rows).toHaveLength(0);
    });

    it('returns not-found when the section does not exist', async () => {
      const result: 'deleted' | 'not-found' = await runWithUserContext(
        { user: 'test', database: db },
        () => repo.delete('St-NOPE'),
      );

      expect(result).toBe('not-found');
    });

    it('throws StillReferencedError when a category tag references the section', async () => {
      await seedTaxSection(db, {
        code: 'St-USED',
        name: 'Used',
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

      await seedTaxTag(db, categoryId, 'St-USED');

      const promise: Promise<'deleted' | 'not-found'> = runWithUserContext(
        { user: 'test', database: db },
        () => repo.delete('St-USED'),
      );

      await expect(promise).rejects.toThrow(StillReferencedError);
    });
  });
});
