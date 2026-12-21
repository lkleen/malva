import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryKind, CategoryRow } from '@malva/shared/contracts/categories';
import type { TaxSection, TaxTag } from '@malva/shared/contracts/tax-tags';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type { ZodType } from 'zod';
import { DATE_PRESETS_SETTING_KEY, DatePresetListSchema } from '../settings/date-presets';
import { TABLE_DENSITIES_SETTING_KEY, TableDensitiesSchema } from '../settings/table-density';
import { TAX_NOT_RELEVANT_CODE } from '../tax/tax-section-defaults';

/**
 * Pure mapping of the rows read from a Hibiscus database (`hibiscus-reader.ts`) to Malva's rows.
 * Source ids are kept. A reference to a row the Hibiscus database no longer has becomes `null`
 * and is counted in `skippedReferences`; a tax tag that cannot be kept is dropped and counted.
 */

/** A `konto` row as the reader selects it. */
export interface HibiscusKontoRow {
  readonly id: number;
  readonly kontonummer: string;
  readonly name: string;
  readonly bezeichnung: string | null;
  readonly waehrung: string;
  readonly saldo: number | null;
  /** `DATETIME`: when `saldo` was fetched. */
  readonly saldo_datum: string | null;
  readonly iban: string | null;
  readonly bic: string | null;
  readonly kategorie: string | null;
}

/** An `umsatztyp` row (a category) as the reader selects it. */
export interface HibiscusUmsatztypRow {
  readonly id: number;
  readonly name: string;
  readonly nummer: string | null;
  readonly pattern: string | null;
  readonly isregex: number | null;
  /** 0 = expense, 1 = income, anything else = any. */
  readonly umsatztyp: number | null;
  readonly parent_id: number | null;
  /** `"r,g,b"` (Hibiscus) or `#rrggbb`; used only when `customcolor = 1`. */
  readonly color: string | null;
  readonly customcolor: number | null;
  readonly kommentar: string | null;
  readonly konto_id: number | null;
  readonly konto_kategorie: string | null;
  /** Bit 1: skip in reports. */
  readonly flags: number | null;
}

/** An `umsatz` row (a transaction) as the reader selects it; dates are `YYYY-MM-DD` strings. */
export interface HibiscusUmsatzRow {
  readonly id: number;
  readonly konto_id: number;
  readonly empfaenger_konto: string | null;
  readonly empfaenger_blz: string | null;
  readonly empfaenger_name: string | null;
  readonly empfaenger_name2: string | null;
  readonly betrag: number;
  readonly zweck: string | null;
  readonly zweck2: string | null;
  readonly zweck3: string | null;
  readonly datum: string;
  readonly valuta: string | null;
  readonly saldo: number | null;
  readonly art: string | null;
  readonly gvcode: string | null;
  readonly endtoendid: string | null;
  readonly purposecode: string | null;
  readonly customerref: string | null;
  readonly mandateid: string | null;
  readonly creditorid: string | null;
  readonly kommentar: string | null;
  readonly umsatztyp_id: number | null;
  /** Bit 2: not yet booked (pending). */
  readonly flags: number | null;
}

/** An `hf_tax_section` row; older tables have only `code`, the missing columns read as `null`. */
export interface HibiscusTaxSectionRow {
  readonly code: string;
  readonly name: string | null;
  readonly form: string | null;
  readonly belongs: string | null;
  readonly excludes: string | null;
  readonly receipts: string | null;
  readonly note: string | null;
}

/** An `hf_category_tax_tag` row. */
export interface HibiscusTaxTagRow {
  readonly category_id: number;
  readonly code: string;
}

/** An `hf_user_setting` row; `value` is JSON text (or already parsed for a MySQL `JSON` column). */
export interface HibiscusUserSettingRow {
  readonly user_name: string;
  readonly setting_key: string;
  readonly value: unknown;
}

/** Mapped rows plus the references that pointed at missing rows (stored as `null` or dropped). */
export interface Mapped<T> {
  readonly rows: T[];
  readonly skippedReferences: number;
}

/** One Malva setting to upsert. */
export interface MappedSetting {
  readonly key: string;
  readonly value: unknown;
}

/** The Hibiscus data cannot be imported as it is; the message says why. */
export class HibiscusDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HibiscusDataError';
  }
}

const UMSATZTYP_EXPENSE: number = 0;
const UMSATZTYP_INCOME: number = 1;
const CATEGORY_FLAG_SKIP_REPORTS: number = 1;
const UMSATZ_FLAG_PENDING: number = 2;
const MAX_RGB: number = 255;

/** Rounded to 2 decimals (half away from zero); `-0` becomes `0`. */
export function roundToCents(value: number): number {
  const rounded: number = Number(value.toFixed(2));
  return rounded === 0 ? 0 : rounded;
}

function roundOrNull(value: number | null): number | null {
  return value === null ? null : roundToCents(value);
}

/** The `YYYY-MM-DD` part of a `DATE` (or `DATETIME`) string. */
function datePart(value: string): string {
  const date: string = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new HibiscusDataError(`Unreadable date: ${value}`);
  }
  return date;
}

export function mapAccounts(rows: readonly HibiscusKontoRow[]): AccountRow[] {
  return rows.map((row: HibiscusKontoRow): AccountRow => ({
    id: row.id,
    holder_name: row.name,
    label: row.bezeichnung,
    account_number: row.kontonummer,
    iban: row.iban,
    bic: row.bic,
    currency: row.waehrung,
    balance: roundOrNull(row.saldo),
    balance_date: row.saldo_datum === null ? null : datePart(row.saldo_datum),
    category: row.kategorie,
    // Hibiscus has no account type; the user chooses one in Malva.
    type: null,
    // Not linked to a bank connection yet; Hibiscus does not know Malva's connections.
    bank_connection_id: null,
    bank_account_number: null,
    bank_subaccount: null,
  }));
}

/** `umsatztyp`: 0 → `expense`, 1 → `income`, anything else (incl. `null`) → `null` (= any). */
export function categoryKind(umsatztyp: number | null): CategoryKind | null {
  if (umsatztyp === UMSATZTYP_EXPENSE) return 'expense';
  if (umsatztyp === UMSATZTYP_INCOME) return 'income';
  return null;
}

/** One `r,g,b` component: an integer 0–255. */
function rgbComponent(text: string): number | null {
  const trimmed: string = text.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const value: number = Number(trimmed);
  return value <= MAX_RGB ? value : null;
}

/**
 * The category colour as `#rrggbb` (lower case): only when `customcolor = 1`, from `"r,g,b"` or
 * `#rrggbb`; anything unparsable is `null`.
 */
export function categoryColor(color: string | null, customcolor: number | null): string | null {
  if (customcolor !== 1 || color === null) return null;
  const trimmed: string = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  const parts: string[] = trimmed.split(',');
  if (parts.length !== 3) return null;
  const components: (number | null)[] = parts.map(rgbComponent);
  if (components.some((component: number | null): boolean => component === null)) return null;
  return `#${components
    .map((component: number | null): string => (component ?? 0).toString(16).padStart(2, '0'))
    .join('')}`;
}

function hasFlag(flags: number | null, bit: number): boolean {
  return ((flags ?? 0) & bit) !== 0;
}

/** Keeps `id` when it is in `known`; otherwise `null`, counted by `onSkip`. */
function knownOrNull(
  id: number | null,
  known: ReadonlySet<number>,
  onSkip: () => void,
): number | null {
  if (id === null) return null;
  if (known.has(id)) return id;
  onSkip();
  return null;
}

/**
 * Categories; `parent_id` and `account_id` pointing at missing rows become `null` (counted).
 * `accountIds`: the ids of the imported accounts.
 */
export function mapCategories(
  rows: readonly HibiscusUmsatztypRow[],
  accountIds: ReadonlySet<number>,
): Mapped<CategoryRow> {
  const categoryIds: Set<number> = new Set<number>(
    rows.map((row: HibiscusUmsatztypRow): number => row.id),
  );
  let skippedReferences: number = 0;
  const skip = (): void => {
    skippedReferences += 1;
  };
  const mapped: CategoryRow[] = rows.map((row: HibiscusUmsatztypRow): CategoryRow => ({
    id: row.id,
    name: row.name,
    parent_id: knownOrNull(row.parent_id, categoryIds, skip),
    number: row.nummer,
    pattern: row.pattern,
    is_regex: row.isregex === 1,
    kind: categoryKind(row.umsatztyp),
    color: categoryColor(row.color, row.customcolor),
    comment: row.kommentar,
    account_id: knownOrNull(row.konto_id, accountIds, skip),
    account_category: row.konto_kategorie,
    skip_in_reports: hasFlag(row.flags, CATEGORY_FLAG_SKIP_REPORTS),
  }));
  return { rows: mapped, skippedReferences };
}

/** `zweck`, `zweck2`, `zweck3` without the `null`s, joined with `''`; `null` when nothing is left. */
export function joinPurpose(
  row: Pick<HibiscusUmsatzRow, 'zweck' | 'zweck2' | 'zweck3'>,
): string | null {
  const purpose: string = [row.zweck, row.zweck2, row.zweck3]
    .filter((part: string | null): part is string => part !== null)
    .join('');
  return purpose.length === 0 ? null : purpose;
}

/** The ids the transactions may refer to. */
export interface TransactionReferences {
  readonly accountIds: ReadonlySet<number>;
  readonly categoryIds: ReadonlySet<number>;
}

/**
 * Transactions; a `category_id` pointing at a missing category becomes `null` (counted). A
 * transaction of a missing account cannot be stored (`account_id` is required) and throws
 * `HibiscusDataError`. A missing `valuta` falls back to `datum` (`value_date` is required).
 */
export function mapTransactions(
  rows: readonly HibiscusUmsatzRow[],
  references: TransactionReferences,
): Mapped<TransactionRow> {
  let skippedReferences: number = 0;
  const skip = (): void => {
    skippedReferences += 1;
  };
  const mapped: TransactionRow[] = rows.map((row: HibiscusUmsatzRow): TransactionRow => {
    if (!references.accountIds.has(row.konto_id)) {
      throw new HibiscusDataError(
        `umsatz ${row.id} belongs to konto ${row.konto_id}, which does not exist`,
      );
    }
    const bookingDate: string = datePart(row.datum);
    return {
      id: row.id,
      account_id: row.konto_id,
      booking_date: bookingDate,
      value_date: row.valuta === null ? bookingDate : datePart(row.valuta),
      amount: roundToCents(row.betrag),
      balance: roundOrNull(row.saldo),
      counterparty_name: row.empfaenger_name,
      counterparty_name2: row.empfaenger_name2,
      counterparty_account: row.empfaenger_konto,
      counterparty_bank_code: row.empfaenger_blz,
      purpose: joinPurpose(row),
      booking_text: row.art,
      transaction_code: row.gvcode,
      end_to_end_id: row.endtoendid,
      purpose_code: row.purposecode,
      customer_reference: row.customerref,
      mandate_id: row.mandateid,
      creditor_id: row.creditorid,
      comment: row.kommentar,
      category_id: knownOrNull(row.umsatztyp_id, references.categoryIds, skip),
      pending: hasFlag(row.flags, UMSATZ_FLAG_PENDING),
      bank_reference: null,
    };
  });
  return { rows: mapped, skippedReferences };
}

/**
 * Tax sections; the built-in `St-0` is skipped (Malva keeps its own). A section without a name
 * (older tables have only `code`) is named after its code.
 */
export function mapTaxSections(rows: readonly HibiscusTaxSectionRow[]): TaxSection[] {
  return rows
    .filter((row: HibiscusTaxSectionRow): boolean => row.code !== TAX_NOT_RELEVANT_CODE)
    .map((row: HibiscusTaxSectionRow): TaxSection => ({
      code: row.code,
      name: row.name === null || row.name.trim().length === 0 ? row.code : row.name,
      form: row.form,
      belongs: row.belongs,
      excludes: row.excludes,
      receipts: row.receipts,
      note: row.note,
    }));
}

/** The categories and section codes tax tags may point at (`St-0` is always allowed). */
export interface TaxTagReferences {
  readonly categoryIds: ReadonlySet<number>;
  readonly sectionCodes: ReadonlySet<string>;
}

/** Tax tags; a tag of a missing category or with an unknown section code is dropped (counted). */
export function mapTaxTags(
  rows: readonly HibiscusTaxTagRow[],
  references: TaxTagReferences,
): Mapped<TaxTag> {
  const kept: TaxTag[] = [];
  let skippedReferences: number = 0;
  for (const row of rows) {
    const codeKnown: boolean =
      row.code === TAX_NOT_RELEVANT_CODE || references.sectionCodes.has(row.code);
    if (references.categoryIds.has(row.category_id) && codeKnown) {
      kept.push({ category_id: row.category_id, code: row.code });
    } else {
      skippedReferences += 1;
    }
  }
  return { rows: kept, skippedReferences };
}

/** The settings this app knows, each with the schema its value must pass. */
const KNOWN_SETTINGS: ReadonlyMap<string, ZodType<unknown>> = new Map<string, ZodType<unknown>>([
  [DATE_PRESETS_SETTING_KEY, DatePresetListSchema],
  [TABLE_DENSITIES_SETTING_KEY, TableDensitiesSchema],
]);

/** The rows of `username`; when none match and the table holds exactly one user, that user's. */
function rowsOfUser(
  rows: readonly HibiscusUserSettingRow[],
  username: string,
): readonly HibiscusUserSettingRow[] {
  const own: HibiscusUserSettingRow[] = rows.filter(
    (row: HibiscusUserSettingRow): boolean => row.user_name === username,
  );
  if (own.length > 0) return own;
  const users: Set<string> = new Set<string>(
    rows.map((row: HibiscusUserSettingRow): string => row.user_name),
  );
  return users.size === 1 ? rows : [];
}

/** The parsed JSON value; `undefined` when the text is not JSON. */
function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value ?? undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The user's settings: only keys this app knows, only values that parse as JSON and pass the
 * key's schema; everything else is skipped.
 */
export function mapUserSettings(
  rows: readonly HibiscusUserSettingRow[],
  username: string,
): MappedSetting[] {
  const settings: MappedSetting[] = [];
  for (const row of rowsOfUser(rows, username)) {
    const schema: ZodType<unknown> | undefined = KNOWN_SETTINGS.get(row.setting_key);
    if (schema === undefined) continue;
    const parsed: ReturnType<typeof schema.safeParse> = schema.safeParse(parseJson(row.value));
    if (parsed.success) settings.push({ key: row.setting_key, value: parsed.data });
  }
  return settings;
}
