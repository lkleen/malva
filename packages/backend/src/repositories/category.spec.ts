import { describe, it, expect, beforeEach } from 'vitest';
import { createTestDb } from '../db/test-db';
import type { Db } from '../db/database';
import { runWithUserContext } from '../db/database';
import { PostgresCategoryRepository } from './category';
import { seedAccount, seedCategory, seedTaxSection, seedTaxTag } from './testing/seed';
import { MissingReferenceError } from './repository-errors';

describe('PostgresCategoryRepository', () => {
  let db: Db;
  let repo: PostgresCategoryRepository;

  beforeEach(async () => {
    db = await createTestDb();
    repo = new PostgresCategoryRepository();
  });

  describe('list', () => {
    it('returns every category ordered by number NULLS LAST, name, then id', async () => {
      await seedCategory(db, {
        name: 'Zulu',
        parent_id: null,
        number: '2',
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });
      await seedCategory(db, {
        name: 'Alpha',
        parent_id: null,
        number: '1',
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: null,
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });
      await seedCategory(db, {
        name: 'Bravo',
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
      await seedCategory(db, {
        name: 'Alfa',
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

      const categories = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.list(),
      );

      expect(categories).toHaveLength(4);
      expect(categories[0]!.name).toBe('Alpha');
      expect(categories[1]!.name).toBe('Zulu');
      expect(categories[2]!.name).toBe('Alfa');
      expect(categories[3]!.name).toBe('Bravo');
    });

    it('returns all CategoryRow columns in CATEGORY_COLUMNS order', async () => {
      const accountId = await seedAccount(db, {
        holder_name: 'Test',
        label: 'Test',
        account_number: '1234',
        iban: null,
        bic: null,
        currency: 'EUR',
        balance: null,
        category: 'business',
        balance_date: null,
        bank_connection_id: null,
        bank_account_number: null,
        bank_subaccount: null,
        type: null,
      });

      const parentId = await seedCategory(db, {
        name: 'Parent',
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

      const id = await seedCategory(db, {
        name: 'Office Supplies',
        parent_id: parentId,
        number: 'B-01',
        pattern: 'staples,paper',
        is_regex: false,
        kind: 'expense',
        color: '#ff0000',
        comment: 'Recurring',
        account_id: accountId,
        account_category: 'business',
        skip_in_reports: true,
      });

      const categories = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.list(),
      );

      const category = categories.find((c) => c.id === id);
      expect(category).toEqual({
        id,
        name: 'Office Supplies',
        parent_id: parentId,
        number: 'B-01',
        pattern: 'staples,paper',
        is_regex: false,
        kind: 'expense',
        color: '#ff0000',
        comment: 'Recurring',
        account_id: accountId,
        account_category: 'business',
        skip_in_reports: true,
      });
    });

    it('returns an empty array when no categories exist', async () => {
      const categories = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.list(),
      );

      expect(categories).toEqual([]);
    });
  });

  describe('create', () => {
    it('creates a category without a tax tag and returns it as stored', async () => {
      const result = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.create({
          name: 'Groceries',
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
          taxTag: null,
        }),
      );

      expect(result).toMatchObject({ name: 'Groceries', parent_id: null });
      expect(result.id).toBeGreaterThan(0);

      // Verify no tax tag was created
      const tags = await db.query<{ category_id: number }>(
        'SELECT category_id FROM category_tax_tags WHERE category_id = $1',
        [result.id],
      );
      expect(tags).toHaveLength(0);
    });

    it('creates a category with a tax tag in one transaction', async () => {
      await seedTaxSection(db, {
        code: 'St-TEST',
        name: 'Test',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      const result = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.create({
          name: 'Work Tools',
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
          taxTag: 'St-TEST',
        }),
      );

      expect(result.name).toBe('Work Tools');

      // Verify the tax tag was created
      const tags = await db.query<{ code: string }>(
        'SELECT code FROM category_tax_tags WHERE category_id = $1',
        [result.id],
      );
      expect(tags).toEqual([{ code: 'St-TEST' }]);
    });

    it('throws MissingReferenceError for an unknown parent_id', async () => {
      const promise = runWithUserContext({ user: 'test', database: db }, () =>
        repo.create({
          name: 'Child',
          parent_id: 999999,
          number: null,
          pattern: null,
          is_regex: false,
          kind: null,
          color: null,
          comment: null,
          account_id: null,
          account_category: null,
          skip_in_reports: false,
          taxTag: null,
        }),
      );

      await expect(promise).rejects.toThrow(MissingReferenceError);
      await expect(promise).rejects.toMatchObject({ reference: 'parent' });
    });

    it('throws MissingReferenceError for an unknown account_id', async () => {
      const promise = runWithUserContext({ user: 'test', database: db }, () =>
        repo.create({
          name: 'Account-limited',
          parent_id: null,
          number: null,
          pattern: null,
          is_regex: false,
          kind: null,
          color: null,
          comment: null,
          account_id: 999999,
          account_category: null,
          skip_in_reports: false,
          taxTag: null,
        }),
      );

      await expect(promise).rejects.toThrow(MissingReferenceError);
      await expect(promise).rejects.toMatchObject({ reference: 'account' });
    });

    it('throws MissingReferenceError for an unknown tax section', async () => {
      const promise = runWithUserContext({ user: 'test', database: db }, () =>
        repo.create({
          name: 'Tax Test',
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
          taxTag: 'St-NOPE',
        }),
      );

      await expect(promise).rejects.toThrow(MissingReferenceError);
      await expect(promise).rejects.toMatchObject({ reference: 'tax-section' });
    });
  });

  describe('update', () => {
    it('updates a category when expected values match and returns updated', async () => {
      const id = await seedCategory(db, {
        name: 'Transport',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: 'old',
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      const result = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: {
            name: 'Transport',
            parent_id: null,
            number: null,
            pattern: null,
            is_regex: false,
            kind: null,
            color: null,
            comment: 'old',
            account_id: null,
            account_category: null,
            skip_in_reports: false,
          },
          next: {
            name: 'Transport',
            parent_id: null,
            number: 'T-01',
            pattern: null,
            is_regex: false,
            kind: 'expense',
            color: '#00ff00',
            comment: 'new',
            account_id: null,
            account_category: null,
            skip_in_reports: true,
          },
          taxTag: { expected: null, next: null },
        }),
      );

      expect(result).toBe('updated');

      // Verify the changes
      const rows = await db.query<{
        number: string;
        kind: string;
        color: string;
        comment: string;
        skip_in_reports: boolean;
      }>('SELECT number, kind, color, comment, skip_in_reports FROM categories WHERE id = $1', [
        id,
      ]);
      expect(rows[0]).toEqual({
        number: 'T-01',
        kind: 'expense',
        color: '#00ff00',
        comment: 'new',
        skip_in_reports: true,
      });
    });

    it('guards on every column using IS NOT DISTINCT FROM', async () => {
      const id = await seedCategory(db, {
        name: 'Test',
        parent_id: null,
        number: null,
        pattern: null,
        is_regex: false,
        kind: null,
        color: null,
        comment: 'actual',
        account_id: null,
        account_category: null,
        skip_in_reports: false,
      });

      const result = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: {
            name: 'Test',
            parent_id: null,
            number: null,
            pattern: null,
            is_regex: false,
            kind: null,
            color: null,
            comment: 'stale',
            account_id: null,
            account_category: null,
            skip_in_reports: false,
          },
          next: {
            name: 'Test',
            parent_id: null,
            number: null,
            pattern: null,
            is_regex: false,
            kind: null,
            color: null,
            comment: 'new',
            account_id: null,
            account_category: null,
            skip_in_reports: false,
          },
          taxTag: { expected: null, next: null },
        }),
      );

      expect(result).toBe('conflict');
    });

    it('returns conflict when the tax tag expected value does not match', async () => {
      const id = await seedCategory(db, {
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

      await seedTaxSection(db, {
        code: 'St-X',
        name: 'X',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      });

      await seedTaxTag(db, id, 'St-X');

      const result = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: {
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
          },
          next: {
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
          },
          taxTag: { expected: null, next: null },
        }),
      );

      expect(result).toBe('conflict');
    });

    it('returns not-found when the category does not exist', async () => {
      const result = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(999999, {
          expected: {
            name: 'Ghost',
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
          },
          next: {
            name: 'Ghost',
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
          },
          taxTag: { expected: null, next: null },
        }),
      );

      expect(result).toBe('not-found');
    });

    it('returns cycle when parent_id creates a cycle to itself', async () => {
      const id = await seedCategory(db, {
        name: 'Self',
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

      const result = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: {
            name: 'Self',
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
          },
          next: {
            name: 'Self',
            parent_id: id,
            number: null,
            pattern: null,
            is_regex: false,
            kind: null,
            color: null,
            comment: null,
            account_id: null,
            account_category: null,
            skip_in_reports: false,
          },
          taxTag: { expected: null, next: null },
        }),
      );

      expect(result).toBe('cycle');
    });

    it('returns cycle when parent_id creates a cycle through ancestors', async () => {
      const grandparentId = await seedCategory(db, {
        name: 'Grandparent',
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

      const parentId = await seedCategory(db, {
        name: 'Parent',
        parent_id: grandparentId,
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

      const childId = await seedCategory(db, {
        name: 'Child',
        parent_id: parentId,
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

      // Try to make Grandparent a child of Child
      const result = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(grandparentId, {
          expected: {
            name: 'Grandparent',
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
          },
          next: {
            name: 'Grandparent',
            parent_id: childId,
            number: null,
            pattern: null,
            is_regex: false,
            kind: null,
            color: null,
            comment: null,
            account_id: null,
            account_category: null,
            skip_in_reports: false,
          },
          taxTag: { expected: null, next: null },
        }),
      );

      expect(result).toBe('cycle');
    });

    it('updates the category and its tax tag together in one transaction', async () => {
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

      const id = await seedCategory(db, {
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

      await seedTaxTag(db, id, 'St-A');

      const result = await runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: {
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
          },
          next: {
            name: 'Updated',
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
          },
          taxTag: { expected: 'St-A', next: 'St-B' },
        }),
      );

      expect(result).toBe('updated');

      // Verify both changes
      const categories = await db.query<{ name: string }>(
        'SELECT name FROM categories WHERE id = $1',
        [id],
      );
      expect(categories[0]!.name).toBe('Updated');

      const tags = await db.query<{ code: string }>(
        'SELECT code FROM category_tax_tags WHERE category_id = $1',
        [id],
      );
      expect(tags[0]!.code).toBe('St-B');
    });

    it('throws MissingReferenceError for an unknown parent_id', async () => {
      const id = await seedCategory(db, {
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

      const promise = runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: {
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
          },
          next: {
            name: 'Test',
            parent_id: 999999,
            number: null,
            pattern: null,
            is_regex: false,
            kind: null,
            color: null,
            comment: null,
            account_id: null,
            account_category: null,
            skip_in_reports: false,
          },
          taxTag: { expected: null, next: null },
        }),
      );

      await expect(promise).rejects.toThrow(MissingReferenceError);
      await expect(promise).rejects.toMatchObject({ reference: 'parent' });
    });

    it('throws MissingReferenceError for an unknown account_id', async () => {
      const id = await seedCategory(db, {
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

      const promise = runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: {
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
          },
          next: {
            name: 'Test',
            parent_id: null,
            number: null,
            pattern: null,
            is_regex: false,
            kind: null,
            color: null,
            comment: null,
            account_id: 999999,
            account_category: null,
            skip_in_reports: false,
          },
          taxTag: { expected: null, next: null },
        }),
      );

      await expect(promise).rejects.toThrow(MissingReferenceError);
      await expect(promise).rejects.toMatchObject({ reference: 'account' });
    });

    it('throws MissingReferenceError for an unknown tax section', async () => {
      const id = await seedCategory(db, {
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

      const promise = runWithUserContext({ user: 'test', database: db }, () =>
        repo.update(id, {
          expected: {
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
          },
          next: {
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
          },
          taxTag: { expected: null, next: 'St-NOPE' },
        }),
      );

      await expect(promise).rejects.toThrow(MissingReferenceError);
      await expect(promise).rejects.toMatchObject({ reference: 'tax-section' });
    });
  });
});
