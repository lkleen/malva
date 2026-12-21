import type { StatementFile } from '@malva/shared/contracts/statements';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { roundToCents } from '../import/hibiscus-mapping';
import type {
  ParsedStatement,
  StatementAccount,
  StatementBalance,
  StatementEntry,
} from './statement';
import { StatementError } from './statement';

/**
 * Pure parser of an uploaded CAMT file — camt.052.001.02–08 (account report, `Rpt`) or
 * camt.053.001.02–08 (statement, `Stmt`) — into the transport-neutral statement model. One
 * `ParsedStatement` per `Rpt` / `Stmt`. Text values are kept as given; only values of XSD types
 * that collapse whitespace (dates, amounts, codes, IBAN) are trimmed before they are read.
 */

/** Elements that may repeat and are therefore always read as arrays. */
const ARRAY_ELEMENTS: ReadonlySet<string> = new Set([
  'Stmt',
  'Rpt',
  'Ntry',
  'NtryDtls',
  'TxDtls',
  'Ustrd',
  'Bal',
  'AddtlNtryInf',
]);

const XML_PARSER: XMLParser = new XMLParser({
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  ignoreAttributes: false,
  trimValues: false,
  // Attribute names (`Ccy`, …) never match an element name in the set.
  isArray: (tagName: string): boolean => ARRAY_ELEMENTS.has(tagName),
});

/** The namespace of a camt.052 / camt.053 document; group 1 is the message, group 2 the version. */
const CAMT_NAMESPACE: RegExp = /urn:iso:std:iso:20022:tech:xsd:camt\.(05[23])\.001\.(\d{2})/g;
const MIN_VERSION: number = 2;
const MAX_VERSION: number = 8;

const AMOUNT_PATTERN: RegExp = /^\d+(\.\d+)?$/;
const DATE_PATTERN: RegExp = /^\d{4}-\d{2}-\d{2}/;
const CURRENCY_PATTERN: RegExp = /^[A-Z]{3}$/;
const NOT_PROVIDED: string = 'NOTPROVIDED';

type XmlNode = Readonly<Record<string, unknown>>;

interface MessageType {
  readonly kind: ParsedStatement['kind'];
  /** The message number in the namespace: `052` or `053`. */
  readonly message: string;
  readonly root: string;
  readonly item: string;
}

const MESSAGE_TYPES: readonly MessageType[] = [
  { kind: 'report', message: '052', root: 'BkToCstmrAcctRpt', item: 'Rpt' },
  { kind: 'statement', message: '053', root: 'BkToCstmrStmt', item: 'Stmt' },
];

export function parseCamt(file: StatementFile): ParsedStatement[] {
  if (XMLValidator.validate(file.xml) !== true) {
    throw new StatementError('invalid-xml', file.name, 'The file is not well-formed XML.');
  }
  const document: unknown = at(XML_PARSER.parse(file.xml), ['Document']);
  if (!isNode(document)) {
    throw new StatementError('unsupported-format', file.name, 'The file is not a CAMT document.');
  }
  const type: MessageType | undefined = MESSAGE_TYPES.find(
    (candidate: MessageType) => document[candidate.root] !== undefined,
  );
  if (!type || !hasSupportedNamespace(file.xml, type)) {
    throw new StatementError(
      'unsupported-format',
      file.name,
      'Only camt.052.001.02–08 and camt.053.001.02–08 files are supported.',
    );
  }
  const root: unknown = document[type.root];
  const items: unknown[] = list(at(root, [type.item]));
  if (items.length === 0) fail(file.name, `${type.root} holds no ${type.item}.`);
  const groupCreated: string | null = text(root, ['GrpHdr', 'CreDtTm'], file.name);
  return items.map((item: unknown) =>
    parseStatement(item, { file: file.name, kind: type.kind, groupCreated }),
  );
}

function hasSupportedNamespace(xml: string, type: MessageType): boolean {
  return [...xml.matchAll(CAMT_NAMESPACE)].some((match: RegExpExecArray) => {
    const version: number = Number(match[2]);
    return match[1] === type.message && version >= MIN_VERSION && version <= MAX_VERSION;
  });
}

interface StatementContext {
  readonly file: string;
  readonly kind: ParsedStatement['kind'];
  /** `GrpHdr/CreDtTm`, the last fallback for the period. */
  readonly groupCreated: string | null;
}

function parseStatement(item: unknown, context: StatementContext): ParsedStatement {
  const file: string = context.file;
  const entries: StatementEntry[] = list(at(item, ['Ntry'])).map((entry: unknown) =>
    parseEntry(entry, file),
  );
  const balances: unknown[] = list(at(item, ['Bal']));
  const openingBalance: StatementBalance | null = findBalance(balances, ['OPBD', 'PRCD'], file);
  const closingBalance: StatementBalance | null = findBalance(balances, ['CLBD'], file);
  const account: StatementAccount = parseAccount(item, file);
  const period: Period = parsePeriod(item, entries, context);
  return {
    account,
    kind: context.kind,
    from: period.from,
    to: period.to,
    openingBalance,
    closingBalance,
    entries: withRunningBalance(entries, openingBalance),
  };
}

function parseAccount(item: unknown, file: string): StatementAccount {
  const account: unknown = at(item, ['Acct']);
  const iban: string = requiredText(account, ['Id', 'IBAN'], file).replace(/\s/g, '').toUpperCase();
  if (iban === '') fail(file, 'The account IBAN is empty.');
  const currency: string | null =
    code(account, ['Ccy'], file) ?? firstEntryCurrency(list(at(item, ['Ntry'])), file);
  if (currency === null) fail(file, 'The account currency is missing.');
  return {
    iban,
    bic: identifierCode(account, ['Svcr', 'FinInstnId'], file),
    holderName: text(account, ['Ownr', 'Nm'], file),
    currency: checkedCurrency(currency, file),
  };
}

function firstEntryCurrency(entries: readonly unknown[], file: string): string | null {
  if (entries.length === 0) return null;
  return attribute(at(entries[0], ['Amt']), 'Ccy', file);
}

interface Period {
  readonly from: string;
  readonly to: string;
}

function parsePeriod(
  item: unknown,
  entries: readonly StatementEntry[],
  context: StatementContext,
): Period {
  const file: string = context.file;
  const range: unknown = at(item, ['FrToDt']);
  if (range !== undefined) {
    return {
      from: datePart(requiredCode(range, ['FrDtTm'], file), file),
      to: datePart(requiredCode(range, ['ToDtTm'], file), file),
    };
  }
  if (entries.length > 0) {
    const dates: string[] = entries.map((entry: StatementEntry) => entry.booking_date).sort();
    return { from: dates[0], to: dates[dates.length - 1] };
  }
  const created: string | null =
    code(item, ['CreDtTm'], file) ?? context.groupCreated?.trim() ?? null;
  if (created === null) fail(file, 'The statement has no period, no entries and no CreDtTm.');
  const date: string = datePart(created, file);
  return { from: date, to: date };
}

function findBalance(
  balances: readonly unknown[],
  codes: readonly string[],
  file: string,
): StatementBalance | null {
  const balance: unknown = balances.find((candidate: unknown) => {
    const type: string | null = code(candidate, ['Tp', 'CdOrPrtry', 'Cd'], file);
    return type !== null && codes.includes(type);
  });
  if (balance === undefined) return null;
  return {
    amount: signedAmount(balance, file),
    date: requiredDate(at(balance, ['Dt']), file),
  };
}

function parseEntry(entry: unknown, file: string): StatementEntry {
  const pending: boolean = parseStatus(entry, file);
  const valueDate: string = requiredDate(at(entry, ['ValDt']), file);
  const bookingDateNode: unknown = at(entry, ['BookgDt']);
  if (bookingDateNode === undefined && !pending) {
    fail(file, 'A booked entry has no booking date (BookgDt).');
  }
  const bookingDate: string =
    bookingDateNode === undefined ? valueDate : requiredDate(bookingDateNode, file);
  const amount: number = signedAmount(entry, file);
  const details: unknown = list(at(entry, ['NtryDtls'])).flatMap((group: unknown) =>
    list(at(group, ['TxDtls'])),
  )[0];
  const counterparty: Counterparty = parseCounterparty(details, isDebit(entry, file), file);
  const purpose: string[] = list(at(details, ['RmtInf', 'Ustrd'])).map(
    (line: unknown) => text(line, [], file) ?? '',
  );
  const bookingText: string[] = list(at(entry, ['AddtlNtryInf']))
    .map((line: unknown) => text(line, [], file))
    .filter((line: string | null): line is string => line !== null);
  return {
    booking_date: bookingDate,
    value_date: valueDate,
    amount,
    balance: null,
    counterparty_name: counterparty.name,
    counterparty_name2: null,
    counterparty_account: counterparty.account,
    counterparty_bank_code: counterparty.bankCode,
    purpose: emptyToNull(purpose.join('')),
    booking_text: emptyToNull(bookingText.join(' ')),
    transaction_code: text(entry, ['BkTxCd', 'Prtry', 'Cd'], file),
    end_to_end_id: reference(details, ['Refs', 'EndToEndId'], file),
    purpose_code: text(details, ['Purp', 'Cd'], file),
    customer_reference: null,
    mandate_id: reference(details, ['Refs', 'MndtId'], file),
    creditor_id: creditorId(details, file),
    pending,
    bank_reference:
      reference(entry, ['AcctSvcrRef'], file) ?? reference(details, ['Refs', 'AcctSvcrRef'], file),
  };
}

/** `true` for a pending entry: `Sts` is `PDNG` (v02–v07) or `Sts/Cd` is `PDNG` (v08). */
function parseStatus(entry: unknown, file: string): boolean {
  const status: unknown = at(entry, ['Sts']);
  const value: string | null =
    isNode(status) && status['Cd'] !== undefined
      ? code(status, ['Cd'], file)
      : code(entry, ['Sts'], file);
  if (value === 'BOOK') return false;
  if (value === 'PDNG') return true;
  return fail(
    file,
    `Unsupported entry status ${value ?? '(missing)'}; only BOOK and PDNG are read.`,
  );
}

function isDebit(node: unknown, file: string): boolean {
  const indicator: string = requiredCode(node, ['CdtDbtInd'], file);
  if (indicator === 'DBIT') return true;
  if (indicator === 'CRDT') return false;
  return fail(file, `Invalid CdtDbtInd ${indicator}.`);
}

/** `Amt` signed by `CdtDbtInd`: negative for `DBIT`. */
function signedAmount(node: unknown, file: string): number {
  const amount: string = requiredCode(node, ['Amt'], file);
  if (!AMOUNT_PATTERN.test(amount)) fail(file, `Invalid amount ${amount}.`);
  const value: number = Number(amount);
  return isDebit(node, file) ? 0 - value : value;
}

interface Counterparty {
  readonly name: string | null;
  readonly account: string | null;
  readonly bankCode: string | null;
}

/** The other side of the booking: the creditor of a debit, the debtor of a credit. */
function parseCounterparty(details: unknown, debit: boolean, file: string): Counterparty {
  const side: string = debit ? 'Cdtr' : 'Dbtr';
  const party: unknown = at(details, ['RltdPties', side]);
  const accountId: unknown = at(details, ['RltdPties', `${side}Acct`, 'Id']);
  return {
    name: text(party, ['Nm'], file) ?? text(party, ['Pty', 'Nm'], file),
    account: text(accountId, ['IBAN'], file) ?? text(accountId, ['Othr', 'Id'], file),
    bankCode: identifierCode(details, ['RltdAgts', `${side}Agt`, 'FinInstnId'], file),
  };
}

/** The SEPA creditor identifier: `Cdtr/Id/PrvtId/Othr/Id` (v08: under `Pty`), scheme `SEPA`. */
function creditorId(details: unknown, file: string): string | null {
  const creditor: unknown = at(details, ['RltdPties', 'Cdtr']);
  const party: unknown = at(creditor, ['Pty']) ?? creditor;
  const sepa: unknown = list(at(party, ['Id', 'PrvtId', 'Othr'])).find(
    (other: unknown) => code(other, ['SchmeNm', 'Prtry'], file) === 'SEPA',
  );
  return sepa === undefined ? null : reference(sepa, ['Id'], file);
}

/** The agent's `BICFI` (v08) or `BIC` (v02–v07). */
function identifierCode(node: unknown, path: readonly string[], file: string): string | null {
  const institution: unknown = at(node, path);
  return text(institution, ['BICFI'], file) ?? text(institution, ['BIC'], file);
}

/** Each booked entry gets the balance after it; pending entries and all without an opening, none. */
function withRunningBalance(
  entries: readonly StatementEntry[],
  openingBalance: StatementBalance | null,
): StatementEntry[] {
  if (openingBalance === null) return [...entries];
  let balance: number = openingBalance.amount;
  return entries.map((entry: StatementEntry) => {
    if (entry.pending) return entry;
    balance = roundToCents(balance + entry.amount);
    return { ...entry, balance };
  });
}

/** A `DateAndDateTimeChoice`: `Dt`, or the date part of `DtTm`. */
function requiredDate(choice: unknown, file: string): string {
  const date: string | null = code(choice, ['Dt'], file);
  if (date !== null) return checkedDate(date, file);
  const dateTime: string | null = code(choice, ['DtTm'], file);
  if (dateTime === null) fail(file, 'A required date (Dt or DtTm) is missing.');
  return datePart(dateTime, file);
}

function datePart(dateTime: string, file: string): string {
  return checkedDate(dateTime, file).slice(0, 10);
}

function checkedDate(date: string, file: string): string {
  if (!DATE_PATTERN.test(date)) fail(file, `Invalid date ${date}.`);
  return date;
}

function checkedCurrency(currency: string, file: string): string {
  if (!CURRENCY_PATTERN.test(currency)) fail(file, `Invalid currency ${currency}.`);
  return currency;
}

/** A reference; `NOTPROVIDED` means none. */
function reference(node: unknown, path: readonly string[], file: string): string | null {
  const value: string | null = text(node, path, file);
  return value === NOT_PROVIDED ? null : value;
}

/** A value of a whitespace-collapsing XSD type (code, date, amount): trimmed, empty → `null`. */
function code(node: unknown, path: readonly string[], file: string): string | null {
  const value: string | null = text(node, path, file);
  return value === null ? null : emptyToNull(value.trim());
}

function requiredCode(node: unknown, path: readonly string[], file: string): string {
  const value: string | null = code(node, path, file);
  if (value === null) fail(file, `Required element ${path.join('/')} is missing.`);
  return value;
}

function requiredText(node: unknown, path: readonly string[], file: string): string {
  const value: string | null = text(node, path, file);
  if (value === null) fail(file, `Required element ${path.join('/')} is missing.`);
  return value;
}

/** The text of the element at `path` exactly as given; `null` when absent or empty. */
function text(node: unknown, path: readonly string[], file: string): string | null {
  const value: unknown = at(node, path);
  if (value === undefined) return null;
  if (typeof value === 'string') return emptyToNull(value);
  if (isNode(value)) {
    const content: unknown = value['#text'];
    if (content === undefined) return null;
    if (typeof content === 'string') return emptyToNull(content);
  }
  return fail(file, `Element ${path.join('/')} is not a single text value.`);
}

function attribute(node: unknown, name: string, file: string): string | null {
  if (node === undefined) return null;
  if (!isNode(node)) fail(file, `Element with attribute ${name} is malformed.`);
  const value: unknown = node[`@_${name}`];
  if (value === undefined) return null;
  if (typeof value !== 'string') fail(file, `Attribute ${name} is malformed.`);
  return emptyToNull(value.trim());
}

/** The value at `path`, or `undefined` when an element on the way is absent. */
function at(node: unknown, path: readonly string[]): unknown {
  let current: unknown = node;
  for (const name of path) {
    if (!isNode(current)) return undefined;
    current = current[name];
  }
  return current;
}

/** An element declared in `ARRAY_ELEMENTS`, or one the schema lets repeat, as an array. */
function list(value: unknown): unknown[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function isNode(value: unknown): value is XmlNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function emptyToNull(value: string): string | null {
  return value === '' ? null : value;
}

function fail(file: string, message: string): never {
  throw new StatementError('invalid-statement', file, message);
}
