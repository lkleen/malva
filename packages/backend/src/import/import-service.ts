import type {
  HibiscusImportResult,
  HibiscusSource,
  HibiscusTestResponse,
  ImportError,
  ImportStatus,
} from '@malva/shared/contracts/import';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TaxSection, TaxTag } from '@malva/shared/contracts/tax-tags';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { isDbHostAllowed } from '../config/config';
import type { AllowedDbHost, DataSource } from '../config/config';
import { currentUser, getDb } from '../db/database';
import type { Db } from '../db/database';
import { UserBusyError, whileUserBusy } from '../db/user-activity';
import { TAX_NOT_RELEVANT_CODE } from '../tax/tax-section-defaults';
import {
  HibiscusDataError,
  mapAccounts,
  mapCategories,
  mapTaxSections,
  mapTaxTags,
  mapTransactions,
  mapUserSettings,
} from './hibiscus-mapping';
import type { Mapped, MappedSetting } from './hibiscus-mapping';
import { HibiscusSourceError, maskPassword } from './hibiscus-reader';
import type { HibiscusData, HibiscusReader } from './hibiscus-reader';

/** The import was refused; `code` is the `ImportError` the route answers. */
export class ImportRefusedError extends Error {
  constructor(readonly code: Exclude<ImportError['error'], 'busy' | 'source-failed'>) {
    super(`The import was refused: ${code}`);
    this.name = 'ImportRefusedError';
  }
}

export interface ImportServiceDeps {
  readonly dataSource: DataSource;
  /** `ALLOWED_DB_HOSTS`; checked only with `DATA_SOURCE=postgres`. */
  readonly allowedHosts: readonly AllowedDbHost[];
  readonly reader: HibiscusReader;
}

/** Rows per multi-row `INSERT` (transactions: 21 parameters each, well below Postgres's limit). */
const INSERT_BATCH_SIZE = 1000;

const ACCOUNT_COLUMNS: readonly (keyof AccountRow)[] = [
  'id',
  'holder_name',
  'label',
  'account_number',
  'iban',
  'bic',
  'currency',
  'balance',
  'category',
];

/** `parent_id` is set in a second pass, so the insert order does not matter. */
const CATEGORY_COLUMNS: readonly (keyof CategoryRow)[] = [
  'id',
  'name',
  'number',
  'pattern',
  'is_regex',
  'kind',
  'color',
  'comment',
  'account_id',
  'account_category',
  'skip_in_reports',
];

const TRANSACTION_COLUMNS: readonly (keyof TransactionRow)[] = [
  'id',
  'account_id',
  'booking_date',
  'value_date',
  'amount',
  'balance',
  'counterparty_name',
  'counterparty_name2',
  'counterparty_account',
  'counterparty_bank_code',
  'purpose',
  'booking_text',
  'transaction_code',
  'end_to_end_id',
  'purpose_code',
  'customer_reference',
  'mandate_id',
  'creditor_id',
  'comment',
  'category_id',
  'pending',
];

const TAX_SECTION_COLUMNS: readonly (keyof TaxSection)[] = [
  'code',
  'name',
  'form',
  'belongs',
  'excludes',
  'receipts',
  'note',
];

const TAX_TAG_COLUMNS: readonly (keyof TaxTag)[] = ['category_id', 'code'];

/** One multi-row `INSERT` per batch: `table`, its `columns`, and the `rows` to write. */
interface BulkInsert<T> {
  readonly table: string;
  readonly columns: readonly (keyof T & string)[];
  readonly rows: readonly T[];
}

async function insertRows<T>(tx: Db, insert: BulkInsert<T>): Promise<void> {
  const width: number = insert.columns.length;
  for (let start = 0; start < insert.rows.length; start += INSERT_BATCH_SIZE) {
    const batch: readonly T[] = insert.rows.slice(start, start + INSERT_BATCH_SIZE);
    const params: unknown[] = [];
    const values: string[] = batch.map((row: T, index: number): string => {
      for (const column of insert.columns) params.push(row[column]);
      const placeholders: string[] = insert.columns.map(
        (_column: string, offset: number): string => `$${index * width + offset + 1}`,
      );
      return `(${placeholders.join(', ')})`;
    });
    await tx.execute(
      `INSERT INTO ${insert.table} (${insert.columns.join(', ')}) VALUES ${values.join(', ')}`,
      params,
    );
  }
}

/** Second pass for the category tree: `parent_id` of every category that has one. */
async function setCategoryParents(tx: Db, categories: readonly CategoryRow[]): Promise<void> {
  const children: CategoryRow[] = categories.filter(
    (category: CategoryRow): boolean => category.parent_id !== null,
  );
  for (let start = 0; start < children.length; start += INSERT_BATCH_SIZE) {
    const batch: CategoryRow[] = children.slice(start, start + INSERT_BATCH_SIZE);
    const params: unknown[] = batch.flatMap((category: CategoryRow): unknown[] => [
      category.id,
      category.parent_id,
    ]);
    const values: string[] = batch.map(
      (_category: CategoryRow, index: number): string =>
        `($${index * 2 + 1}::int, $${index * 2 + 2}::int)`,
    );
    await tx.execute(
      `UPDATE categories AS c SET parent_id = v.parent_id
       FROM (VALUES ${values.join(', ')}) AS v(id, parent_id)
       WHERE c.id = v.id`,
      params,
    );
  }
}

/** Moves the table's identity sequence past the largest imported id. */
async function moveSequence(
  tx: Db,
  table: 'accounts' | 'categories' | 'transactions',
): Promise<void> {
  await tx.query(
    `SELECT setval(pg_get_serial_sequence($1, 'id'), max_id)
     FROM (SELECT max(id) AS max_id FROM ${table}) AS m WHERE max_id IS NOT NULL`,
    [table],
  );
}

/** Whether the Malva database holds any account, transaction or category. */
async function holdsData(db: Db): Promise<boolean> {
  const rows: { has_data: boolean }[] = await db.query<{ has_data: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM accounts)
         OR EXISTS (SELECT 1 FROM transactions)
         OR EXISTS (SELECT 1 FROM categories) AS has_data`,
  );
  return rows[0]?.has_data === true;
}

/** The Hibiscus data mapped to Malva rows (tax tags are mapped in the transaction). */
interface MappedImport {
  readonly accounts: AccountRow[];
  readonly categories: Mapped<CategoryRow>;
  readonly transactions: Mapped<TransactionRow>;
  readonly taxSections: TaxSection[];
  readonly settings: MappedSetting[];
}

function mapImport(data: HibiscusData, username: string): MappedImport {
  const accounts: AccountRow[] = mapAccounts(data.accounts);
  const accountIds = new Set<number>(accounts.map((account: AccountRow): number => account.id));
  const categories: Mapped<CategoryRow> = mapCategories(data.categories, accountIds);
  const categoryIds = new Set<number>(
    categories.rows.map((category: CategoryRow): number => category.id),
  );
  return {
    accounts,
    categories,
    transactions: mapTransactions(data.transactions, { accountIds, categoryIds }),
    taxSections: mapTaxSections(data.taxSections ?? []),
    settings: mapUserSettings(data.settings ?? [], username),
  };
}

/**
 * Imports a Hibiscus database into the signed-in user's (empty) Malva database. Runs in the user
 * context set by the user-db middleware (`getDb()`, `currentUser()`).
 */
export class ImportService {
  /** Users with an import running; a second import of the same user is `busy`. */
  private readonly importing: Set<string> = new Set<string>();

  constructor(private readonly deps: ImportServiceDeps) {}

  async status(): Promise<ImportStatus> {
    if (this.deps.dataSource === 'demo') return { available: false, reason: 'demo-mode' };
    if (await holdsData(getDb())) return { available: false, reason: 'not-empty' };
    return { available: true, reason: null };
  }

  /**
   * Connects without importing. A failing connection or a database without the Hibiscus tables
   * answers `ok: false` with the reason, the password masked.
   *
   * @throws ImportRefusedError `demo-mode`, or `host-not-allowed`.
   */
  async test(source: HibiscusSource): Promise<HibiscusTestResponse> {
    this.assertSourceAllowed(source);
    try {
      return { ok: true, contents: await this.deps.reader.inspect(source), error: null };
    } catch (error: unknown) {
      if (!(error instanceof HibiscusSourceError)) throw error;
      return { ok: false, contents: null, error: maskPassword(error.message, source.password) };
    }
  }

  /**
   * Reads the whole Hibiscus database, then writes it in one Malva transaction: all or nothing.
   * Source ids are kept and the identity sequences moved past them. Tax sections of the source
   * replace the seeded defaults (`St-0` stays); the user's known settings are upserted.
   *
   * @throws ImportRefusedError `demo-mode`, `host-not-allowed` or `not-empty`.
   * @throws UserBusyError while an import or a reconfiguration of the user runs.
   * @throws HibiscusSourceError when the source cannot be read or its data cannot be stored.
   */
  async importHibiscus(source: HibiscusSource): Promise<HibiscusImportResult> {
    this.assertSourceAllowed(source);
    const username: string = currentUser();
    const db: Db = getDb();
    // Checked and marked in the same synchronous turn, so two imports never both pass.
    if (this.importing.has(username)) throw new UserBusyError(username);
    this.importing.add(username);
    try {
      return await whileUserBusy(username, () => this.runImport({ db, source, username }));
    } finally {
      this.importing.delete(username);
    }
  }

  /** `demo-mode` with the demo data; with `postgres` the host must be on `ALLOWED_DB_HOSTS`. */
  private assertSourceAllowed(source: HibiscusSource): void {
    if (this.deps.dataSource === 'demo') throw new ImportRefusedError('demo-mode');
    if (this.deps.dataSource === 'postgres' && !isDbHostAllowed(this.deps.allowedHosts, source)) {
      throw new ImportRefusedError('host-not-allowed');
    }
  }

  private async runImport(run: {
    readonly db: Db;
    readonly source: HibiscusSource;
    readonly username: string;
  }): Promise<HibiscusImportResult> {
    // Cheap check first, so a non-empty database is refused before reading the source.
    if (await holdsData(run.db)) throw new ImportRefusedError('not-empty');
    let mapped: MappedImport;
    let data: HibiscusData;
    try {
      data = await this.deps.reader.read(run.source);
      mapped = mapImport(data, run.username);
    } catch (error: unknown) {
      if (error instanceof HibiscusSourceError || error instanceof HibiscusDataError) {
        throw new HibiscusSourceError(maskPassword(error.message, run.source.password));
      }
      throw error;
    }
    return run.db.transaction((tx: Db) => writeImport(tx, { data, mapped }));
  }
}

/** Writes the mapped import inside the open transaction `tx`. */
async function writeImport(
  tx: Db,
  input: { readonly data: HibiscusData; readonly mapped: MappedImport },
): Promise<HibiscusImportResult> {
  const { data, mapped } = input;
  // Blocks concurrent writes to the three tables until commit, then re-checks emptiness: a write
  // that slipped in after the first check refuses the import.
  await tx.execute('LOCK TABLE accounts, categories, transactions IN EXCLUSIVE MODE');
  if (await holdsData(tx)) throw new ImportRefusedError('not-empty');

  await insertRows(tx, { table: 'accounts', columns: ACCOUNT_COLUMNS, rows: mapped.accounts });
  await insertRows(tx, {
    table: 'categories',
    columns: CATEGORY_COLUMNS,
    rows: mapped.categories.rows,
  });
  await setCategoryParents(tx, mapped.categories.rows);
  await insertRows(tx, {
    table: 'transactions',
    columns: TRANSACTION_COLUMNS,
    rows: mapped.transactions.rows,
  });

  if (mapped.taxSections.length > 0) {
    // No tag exists yet (the categories were empty), so the seeded sections can go.
    await tx.execute('DELETE FROM tax_sections WHERE code <> $1', [TAX_NOT_RELEVANT_CODE]);
    await insertRows(tx, {
      table: 'tax_sections',
      columns: TAX_SECTION_COLUMNS,
      rows: mapped.taxSections,
    });
  }
  const sections: { code: string }[] = await tx.query<{ code: string }>(
    'SELECT code FROM tax_sections',
  );
  const taxTags: Mapped<TaxTag> = mapTaxTags(data.taxTags ?? [], {
    categoryIds: new Set(
      mapped.categories.rows.map((category: CategoryRow): number => category.id),
    ),
    sectionCodes: new Set(sections.map((section: { code: string }): string => section.code)),
  });
  await insertRows(tx, {
    table: 'category_tax_tags',
    columns: TAX_TAG_COLUMNS,
    rows: taxTags.rows,
  });

  for (const setting of mapped.settings) {
    await tx.execute(
      `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [setting.key, JSON.stringify(setting.value)],
    );
  }

  await moveSequence(tx, 'accounts');
  await moveSequence(tx, 'categories');
  await moveSequence(tx, 'transactions');

  return {
    accounts: mapped.accounts.length,
    transactions: mapped.transactions.rows.length,
    categories: mapped.categories.rows.length,
    taxSections: mapped.taxSections.length,
    taxTags: taxTags.rows.length,
    settings: mapped.settings.length,
    skippedReferences:
      mapped.categories.skippedReferences +
      mapped.transactions.skippedReferences +
      taxTags.skippedReferences,
  };
}
