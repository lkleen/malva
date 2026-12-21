import { createConnection } from 'mysql2/promise';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import type { HibiscusContents, HibiscusSource } from '@malva/shared/contracts/import';
import type {
  HibiscusKontoRow,
  HibiscusTaxSectionRow,
  HibiscusTaxTagRow,
  HibiscusUmsatzRow,
  HibiscusUmsatztypRow,
  HibiscusUserSettingRow,
} from './hibiscus-mapping';

/** Everything the import reads from a Hibiscus database; `null` for an `hf_*` table it lacks. */
export interface HibiscusData {
  readonly accounts: readonly HibiscusKontoRow[];
  readonly categories: readonly HibiscusUmsatztypRow[];
  readonly transactions: readonly HibiscusUmsatzRow[];
  readonly taxSections: readonly HibiscusTaxSectionRow[] | null;
  readonly taxTags: readonly HibiscusTaxTagRow[] | null;
  readonly settings: readonly HibiscusUserSettingRow[] | null;
}

/** Reads a Hibiscus database. Injected into the import service, so specs need no MariaDB. */
export interface HibiscusReader {
  /** Row counts and which `hf_*` tables exist. @throws HibiscusSourceError */
  inspect(source: HibiscusSource): Promise<HibiscusContents>;
  /** Every row the import needs, from one consistent snapshot. @throws HibiscusSourceError */
  read(source: HibiscusSource): Promise<HibiscusData>;
}

/**
 * The Hibiscus database could not be read: no connection, not a Hibiscus database, or a failing
 * query. The message never holds the password.
 */
export class HibiscusSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HibiscusSourceError';
  }
}

/** The text with every occurrence of the password masked. */
export function maskPassword(message: string, password: string): string {
  return password.length === 0 ? message : message.split(password).join('***');
}

const CONNECT_TIMEOUT_MS: number = 5000;

/** A table the import reads: the columns it needs, and the ones read as `NULL` when missing. */
interface TableSpec {
  readonly table: string;
  readonly required: readonly string[];
  /** Columns older Hibiscus (or hibiscus-frontend) versions may lack. */
  readonly optional: readonly string[];
}

const KONTO: TableSpec = {
  table: 'konto',
  required: ['id', 'kontonummer', 'name', 'waehrung'],
  optional: ['bezeichnung', 'saldo', 'saldo_datum', 'iban', 'bic', 'kategorie'],
};

const UMSATZTYP: TableSpec = {
  table: 'umsatztyp',
  required: ['id', 'name'],
  optional: [
    'nummer',
    'pattern',
    'isregex',
    'umsatztyp',
    'parent_id',
    'color',
    'customcolor',
    'kommentar',
    'konto_id',
    'konto_kategorie',
    'flags',
  ],
};

const UMSATZ: TableSpec = {
  table: 'umsatz',
  required: ['id', 'konto_id', 'betrag', 'datum'],
  optional: [
    'empfaenger_konto',
    'empfaenger_blz',
    'empfaenger_name',
    'empfaenger_name2',
    'zweck',
    'zweck2',
    'zweck3',
    'valuta',
    'saldo',
    'art',
    'gvcode',
    'endtoendid',
    'purposecode',
    'customerref',
    'mandateid',
    'creditorid',
    'kommentar',
    'umsatztyp_id',
    'flags',
  ],
};

const HF_TAX_SECTION: TableSpec = {
  table: 'hf_tax_section',
  required: ['code'],
  optional: ['name', 'form', 'belongs', 'excludes', 'receipts', 'note'],
};

const HF_CATEGORY_TAX_TAG: TableSpec = {
  table: 'hf_category_tax_tag',
  required: ['category_id', 'code'],
  optional: [],
};

const HF_USER_SETTING: TableSpec = {
  table: 'hf_user_setting',
  required: ['user_name', 'setting_key', 'value'],
  optional: [],
};

const HIBISCUS_TABLES: readonly TableSpec[] = [KONTO, UMSATZTYP, UMSATZ];

/** Table name (lower case) → its column names (lower case). */
type SchemaColumns = ReadonlyMap<string, ReadonlySet<string>>;

/** The columns of the import's tables in the connected database. */
async function readSchema(connection: Connection): Promise<SchemaColumns> {
  const tables: string[] = [
    KONTO,
    UMSATZTYP,
    UMSATZ,
    HF_TAX_SECTION,
    HF_CATEGORY_TAX_TAG,
    HF_USER_SETTING,
  ].map((spec: TableSpec): string => spec.table);
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT table_name AS t, column_name AS c FROM information_schema.columns
     WHERE table_schema = DATABASE() AND LOWER(table_name) IN (?)`,
    [tables],
  );
  const schema: Map<string, Set<string>> = new Map<string, Set<string>>();
  for (const row of rows) {
    const table: string = String(row['t']).toLowerCase();
    const columns: Set<string> = schema.get(table) ?? new Set<string>();
    columns.add(String(row['c']).toLowerCase());
    schema.set(table, columns);
  }
  return schema;
}

/** Throws unless `konto`, `umsatztyp` and `umsatz` exist: otherwise not a Hibiscus database. */
function assertHibiscus(schema: SchemaColumns): void {
  const missing: string[] = HIBISCUS_TABLES.filter(
    (spec: TableSpec): boolean => !schema.has(spec.table),
  ).map((spec: TableSpec): string => spec.table);
  if (missing.length > 0) {
    throw new HibiscusSourceError(
      `Not a Hibiscus database: the table(s) ${missing.join(', ')} are missing`,
    );
  }
}

/** `SELECT` of the spec's columns; optional columns the table lacks are read as `NULL`. */
function selectSql(spec: TableSpec, columns: ReadonlySet<string>): string {
  const missing: string[] = spec.required.filter((column: string): boolean => !columns.has(column));
  if (missing.length > 0) {
    throw new HibiscusSourceError(
      `The table ${spec.table} lacks the column(s) ${missing.join(', ')}`,
    );
  }
  const select: string[] = [
    ...spec.required.map((column: string): string => `\`${column}\``),
    ...spec.optional.map((column: string): string =>
      columns.has(column) ? `\`${column}\`` : `NULL AS \`${column}\``,
    ),
  ];
  return `SELECT ${select.join(', ')} FROM \`${spec.table}\` ORDER BY \`${spec.required[0]}\``;
}

/** The spec's rows; `null` when the table does not exist. */
async function readTable<T>(
  connection: Connection,
  spec: TableSpec,
  schema: SchemaColumns,
): Promise<T[] | null> {
  const columns: ReadonlySet<string> | undefined = schema.get(spec.table);
  if (columns === undefined) return null;
  const [rows] = await connection.query<RowDataPacket[]>(selectSql(spec, columns));
  return rows as unknown as T[];
}

async function requireTable<T>(
  connection: Connection,
  spec: TableSpec,
  schema: SchemaColumns,
): Promise<T[]> {
  const rows: T[] | null = await readTable<T>(connection, spec, schema);
  if (rows === null) throw new HibiscusSourceError(`The table ${spec.table} is missing`);
  return rows;
}

async function countRows(connection: Connection, table: string): Promise<number> {
  const [rows] = await connection.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`${table}\``);
  return Number(rows[0]?.['n'] ?? 0);
}

/**
 * Runs `work` on one read-only connection inside a consistent-snapshot, read-only transaction, then
 * closes the connection. Every error becomes a `HibiscusSourceError` with the password masked.
 */
async function withSnapshot<T>(
  source: HibiscusSource,
  work: (connection: Connection) => Promise<T>,
): Promise<T> {
  let connection: Connection | null = null;
  try {
    connection = await createConnection({
      host: source.host,
      port: source.port,
      database: source.name,
      user: source.user,
      password: source.password,
      connectTimeout: CONNECT_TIMEOUT_MS,
      dateStrings: true,
      decimalNumbers: true,
      supportBigNumbers: true,
      multipleStatements: false,
    });
    // A connection error after connecting would otherwise crash the process as unhandled.
    connection.on('error', (): void => undefined);
    await connection.query('SET SESSION TRANSACTION READ ONLY');
    await connection.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    const result: T = await work(connection);
    await connection.query('ROLLBACK');
    return result;
  } catch (error: unknown) {
    const message: string = error instanceof Error ? error.message : String(error);
    throw new HibiscusSourceError(maskPassword(message, source.password));
  } finally {
    // Closing a broken connection may fail too; the outcome is already decided.
    if (connection !== null) await connection.end().catch((): void => connection?.destroy());
  }
}

/** The `HibiscusReader` on a real MariaDB/MySQL: only `SELECT`s, one connection per call. */
export class MysqlHibiscusReader implements HibiscusReader {
  inspect(source: HibiscusSource): Promise<HibiscusContents> {
    return withSnapshot(source, async (connection: Connection): Promise<HibiscusContents> => {
      const schema: SchemaColumns = await readSchema(connection);
      assertHibiscus(schema);
      return {
        accounts: await countRows(connection, KONTO.table),
        transactions: await countRows(connection, UMSATZ.table),
        categories: await countRows(connection, UMSATZTYP.table),
        taxSections: schema.has(HF_TAX_SECTION.table),
        taxTags: schema.has(HF_CATEGORY_TAX_TAG.table),
        settings: schema.has(HF_USER_SETTING.table),
      };
    });
  }

  read(source: HibiscusSource): Promise<HibiscusData> {
    return withSnapshot(source, async (connection: Connection): Promise<HibiscusData> => {
      const schema: SchemaColumns = await readSchema(connection);
      assertHibiscus(schema);
      return {
        accounts: await requireTable<HibiscusKontoRow>(connection, KONTO, schema),
        categories: await requireTable<HibiscusUmsatztypRow>(connection, UMSATZTYP, schema),
        transactions: await requireTable<HibiscusUmsatzRow>(connection, UMSATZ, schema),
        taxSections: await readTable<HibiscusTaxSectionRow>(connection, HF_TAX_SECTION, schema),
        taxTags: await readTable<HibiscusTaxTagRow>(connection, HF_CATEGORY_TAX_TAG, schema),
        settings: await readTable<HibiscusUserSettingRow>(connection, HF_USER_SETTING, schema),
      };
    });
  }
}
