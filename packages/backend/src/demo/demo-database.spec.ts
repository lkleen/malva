import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../db/database';
import { createDemoDatabase } from './demo-database';
import { createRepositories } from '../repositories/create-repositories';
import type { Repositories } from '../repositories/repositories';
import type { AppUserRepository, AppUserDatabaseRecord } from '../repositories/app-user';
import { runWithUserContext } from '../db/database';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type { TaxTag } from '@malva/shared/contracts/tax-tags';
import { demoDataFilePath } from './demo-dataset';
import { DATE_PRESETS_SETTING_KEY } from '../settings/date-presets';
import type { DatePresetList } from '@malva/shared/contracts/user-settings';

const TEST_USERS: readonly string[] = ['demo@example.com', 'test@example.com'];
let db: Db;
let repos: Repositories;

/** Minimal AppUserRepository for tests: no database settings can be saved in demo mode. */
class TestAppUserRepository implements AppUserRepository {
  async getDatabase(): Promise<AppUserDatabaseRecord | null> {
    return null;
  }

  async isDatabaseUsedByOther(): Promise<boolean> {
    return false;
  }

  async saveDatabase(): Promise<void> {
    throw new Error('No database settings can be saved in demo mode');
  }

  async listUsersWithDatabase(): Promise<string[]> {
    return [];
  }
}

beforeAll(async () => {
  db = await createDemoDatabase(demoDataFilePath());
  repos = createRepositories(new TestAppUserRepository());
});

describe('createDemoDatabase', () => {
  it('seeds accounts with correct structure', async () => {
    await runInContext(async (): Promise<void> => {
      const accounts: AccountRow[] = await repos.accounts.list();

      expect(accounts.length).toBe(5);
      for (const account of accounts) {
        expect(account.id).toBeGreaterThan(0);
        expect(account.holder_name).toBeTruthy();
        expect(account.currency).toBe('EUR');
        expect(account.iban).toMatch(/^DE00/);
      }
    });
  });

  it('seeds categories with correct parent-child relationships', async () => {
    await runInContext(async (): Promise<void> => {
      const categories: CategoryRow[] = await repos.categories.list();

      expect(categories.length).toBeGreaterThan(50);

      // Check root categories exist (parent_id = null)
      const roots: CategoryRow[] = categories.filter((c: CategoryRow) => c.parent_id === null);
      expect(roots.length).toBeGreaterThan(5);

      // Check all parent_ids reference existing categories
      const ids: Set<number> = new Set<number>(categories.map((c: CategoryRow) => c.id));
      for (const category of categories) {
        if (category.parent_id !== null) {
          expect(ids.has(category.parent_id)).toBe(true);
        }
        // Check colors are valid hex or null
        if (category.color !== null) {
          expect(category.color).toMatch(/^#[0-9a-f]{6}$/);
        }
      }
    });
  });

  it('seeds transactions with correct structure and purpose field', async () => {
    await runInContext(async (): Promise<void> => {
      const rows: TransactionRow[] = await db.query<TransactionRow>(
        `SELECT * FROM transactions ORDER BY id LIMIT 100`,
      );

      expect(rows.length).toBe(100);
      for (const row of rows) {
        expect(row.id).toBeGreaterThan(0);
        expect(row.account_id).toBeGreaterThan(0);
        expect(row.booking_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(row.value_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(typeof row.amount).toBe('number');
        expect(typeof row.pending).toBe('boolean');
        expect(row.pending).toBe(false);
        // Purpose is a single string: the generated lines joined with a space
        if (row.purpose !== null) {
          expect(typeof row.purpose).toBe('string');
        }
      }
    });
  });

  it('seeds tax tags that reference existing categories', async () => {
    await runInContext(async (): Promise<void> => {
      const tags: TaxTag[] = await repos.taxTags.list();
      const categories: CategoryRow[] = await repos.categories.list();
      const categoryIds: Set<number> = new Set<number>(categories.map((c: CategoryRow) => c.id));

      expect(tags.length).toBeGreaterThan(0);
      for (const tag of tags) {
        expect(categoryIds.has(tag.category_id)).toBe(true);
      }
    });
  });

  it('updates sequences so new rows get ids above seeded ones', async () => {
    await runInContext(async (): Promise<void> => {
      // Get max seeded ids
      const accounts: AccountRow[] = await repos.accounts.list();
      const maxAccountId: number = Math.max(...accounts.map((a: AccountRow) => a.id));

      const categories: CategoryRow[] = await repos.categories.list();
      const maxCategoryId: number = Math.max(...categories.map((c: CategoryRow) => c.id));

      const transactionRows: { id: number }[] = await db.query<{ id: number }>(
        `SELECT id FROM transactions ORDER BY id DESC LIMIT 1`,
      );
      const maxTransactionId: number = transactionRows[0]!.id;

      // Insert new rows and verify they get higher ids
      const newCategory: CategoryRow = await repos.categories.create({
        name: 'Test Category',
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
      });
      expect(newCategory.id).toBeGreaterThan(maxCategoryId);

      const [newAccount] = await db.query<AccountRow>(
        `INSERT INTO accounts (holder_name, label, account_number, iban, bic, currency, balance, category)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        ['Test User', 'Test Account', '999999', 'DE00999999999999', 'TESTDEX0XXX', 'EUR', 0, null],
      );
      expect(newAccount!.id).toBeGreaterThan(maxAccountId);

      const [newTransaction] = await db.query<{ id: number }>(
        `INSERT INTO transactions (account_id, booking_date, value_date, amount, balance, pending)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [newAccount!.id, '2026-12-01', '2026-12-01', 100, 100, false],
      );
      expect(newTransaction!.id).toBeGreaterThan(maxTransactionId);
    });
  });

  it('stores date presets for each user in settings', async () => {
    for (const user of TEST_USERS) {
      await runWithUserContext({ user, database: db }, async (): Promise<void> => {
        const presets: unknown = await repos.settings.get(DATE_PRESETS_SETTING_KEY);

        expect(presets).toBeTruthy();
        expect(Array.isArray(presets)).toBe(true);
        const presetList: DatePresetList = presets as DatePresetList;
        expect(presetList.length).toBeGreaterThan(0);
        // First preset should be the demo's fixed range
        expect(presetList[0]!.id).toBe('demo-data-last-12-months');
      });
    }
  });
});

function runInContext<T>(fn: () => Promise<T>): Promise<T> {
  return runWithUserContext({ user: TEST_USERS[0]!, database: db }, fn);
}
