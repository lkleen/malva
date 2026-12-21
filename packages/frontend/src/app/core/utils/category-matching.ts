import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';

export interface CategoryAssignmentInput {
  readonly transactions: readonly TransactionRow[];
  readonly categories: readonly CategoryRow[];
  readonly accountsById: ReadonlyMap<number, AccountRow>;
}

export interface CategoryAssignment {
  /** Every transaction id → its category, or null when unassigned. */
  readonly byTransactionId: ReadonlyMap<number, CategoryRow | null>;
  /** Categories whose regex pattern does not compile (they never match). */
  readonly invalidPatterns: readonly CategoryRow[];
}

/** The searchable values of one transaction, trimmed as the matching rule requires. */
interface Fields {
  readonly purpose: string;
  readonly name: string;
  readonly name2: string;
  readonly kto: string;
  readonly kom: string;
  readonly art: string;
  readonly purp: string;
  readonly e2eid: string;
  readonly mid: string;
  readonly cid: string;
  readonly ref: string;
}

export interface CompiledCategory {
  readonly category: CategoryRow;
  readonly regex: RegExp | null;
  readonly terms: readonly string[];
}

const WHITESPACE: RegExp = /\s/g;
const UNESCAPED_COMMA: RegExp = /(?<!\\),/;

function trimmed(value: string | null): string {
  return (value ?? '').trim();
}

function nonEmpty(value: string | null): value is string {
  return value !== null && value !== '';
}

function toFields(t: TransactionRow): Fields {
  // purpose is the whole remittance text in one string with newlines removed.
  const purpose: string = (t.purpose ?? '').replace(/\n/g, '');
  return {
    purpose,
    name: trimmed(t.counterparty_name),
    name2: trimmed(t.counterparty_name2),
    kto: trimmed(t.counterparty_account),
    kom: trimmed(t.comment),
    art: trimmed(t.booking_text),
    purp: trimmed(t.purpose_code),
    e2eid: trimmed(t.end_to_end_id),
    mid: trimmed(t.mandate_id),
    cid: trimmed(t.creditor_id),
    ref: trimmed(t.customer_reference),
  };
}

export function compareCategories(a: CategoryRow, b: CategoryRow): number {
  // MySQL's default collation is case-insensitive but accent-sensitive here, like `sensitivity: 'accent'`.
  const byNumber: number = (a.number ?? '').localeCompare(b.number ?? '', undefined, {
    sensitivity: 'accent',
  });
  if (byNumber !== 0) return byNumber;
  const byName: number = a.name.localeCompare(b.name, undefined, { sensitivity: 'accent' });
  return byName !== 0 ? byName : a.id - b.id;
}

/**
 * Java `matches()` is a full match, emulated by anchoring. Java and JS regex dialects differ
 * (possessive quantifiers, `\p{Alpha}`-style classes, inline flags other than the leading ones, ...);
 * a Java-only construct is reported as invalid here.
 */
export function compileCategory(
  category: CategoryRow,
): CompiledCategory | { readonly invalid: true; readonly category: CategoryRow } {
  const pattern: string = category.pattern ?? '';
  if (pattern.trim() === '') return { category, regex: null, terms: [] };
  if (category.is_regex) {
    try {
      return { category, regex: new RegExp('^(?:' + pattern + ')$', 'i'), terms: [] };
    } catch (error: unknown) {
      if (!(error instanceof SyntaxError)) throw error;
      return { invalid: true, category };
    }
  }
  const terms: string[] = pattern
    .toLowerCase()
    .split(UNESCAPED_COMMA)
    .map((term: string) => term.trim().replace(/\\/g, '').replace(WHITESPACE, ''))
    .filter((term: string) => term !== '');
  return { category, regex: null, terms };
}

function typeAccepts(category: CategoryRow, amount: number): boolean {
  if (amount === 0) return true;
  if (amount < 0 && category.kind === 'income') return false;
  if (amount > 0 && category.kind === 'expense') return false;
  return true;
}

function accountAccepts(category: CategoryRow, t: TransactionRow, account: AccountRow): boolean {
  if (category.account_id !== null && category.account_id !== t.account_id) return false;
  if (nonEmpty(category.account_category) && category.account_category !== account.category) {
    return false;
  }
  return true;
}

/** The fields in matching order, which is also the order of the joined text for regex matching. */
function fieldValues(f: Fields): readonly string[] {
  return [f.name, f.name2, f.kto, f.purpose, f.kom, f.art, f.purp, f.e2eid, f.mid, f.cid, f.ref];
}

function regexMatches(regex: RegExp, values: readonly string[]): boolean {
  return regex.test(values.join(' ')) || values.some((value: string) => regex.test(value));
}

/** Lowercased once per transaction; whitespace stripped from name, name2 and purpose (following
 *  the category matching rule's whitespace insensitivity). */
function termValues(f: Fields): readonly string[] {
  const stripped = (value: string): string => value.toLowerCase().replace(WHITESPACE, '');
  return [
    stripped(f.purpose),
    stripped(f.name),
    stripped(f.name2),
    ...[f.kto, f.kom, f.art, f.purp, f.e2eid, f.mid, f.cid, f.ref].map((value: string) =>
      value.toLowerCase(),
    ),
  ];
}

function termsMatch(terms: readonly string[], values: readonly string[], id: number): boolean {
  const idText: string = String(id);
  return terms.some(
    (term: string) => term === idText || values.some((value: string) => value.includes(term)),
  );
}

/** A transaction's fields, computed once and shared by every category tested against it. */
interface Candidate {
  readonly transaction: TransactionRow;
  readonly account: AccountRow;
  readonly fields: Fields;
  readonly values: readonly string[];
  lowered: readonly string[] | null;
}

function toCandidate(transaction: TransactionRow, account: AccountRow): Candidate {
  const fields: Fields = toFields(transaction);
  return { transaction, account, fields, values: fieldValues(fields), lowered: null };
}

function candidateMatches(c: CompiledCategory, candidate: Candidate): boolean {
  const { transaction: t, account } = candidate;
  if (!typeAccepts(c.category, t.amount) || !accountAccepts(c.category, t, account)) return false;
  if (c.regex !== null) return regexMatches(c.regex, candidate.values);
  if (c.terms.length === 0) return false;
  candidate.lowered ??= termValues(candidate.fields);
  return termsMatch(c.terms, candidate.lowered, t.id);
}

/** Type + account scope + pattern, exactly as in the assignment loop; an empty pattern never matches. */
export function matchesCategory(
  compiled: CompiledCategory,
  transaction: TransactionRow,
  account: AccountRow,
): boolean {
  return candidateMatches(compiled, toCandidate(transaction, account));
}

/** Assigns each transaction to a category following the category matching rule. */
export function assignCategories(input: CategoryAssignmentInput): CategoryAssignment {
  const invalidPatterns: CategoryRow[] = [];
  const compiled: CompiledCategory[] = [];
  for (const category of [...input.categories].sort(compareCategories)) {
    const result: ReturnType<typeof compileCategory> = compileCategory(category);
    if ('invalid' in result) {
      invalidPatterns.push(category);
      compiled.push({ category, regex: null, terms: [] });
    } else {
      compiled.push(result);
    }
  }
  const categoriesById: Map<number, CategoryRow> = new Map<number, CategoryRow>(
    input.categories.map((category: CategoryRow): [number, CategoryRow] => [category.id, category]),
  );
  const byTransactionId: Map<number, CategoryRow | null> = new Map<number, CategoryRow | null>();

  for (const t of input.transactions) {
    if (t.category_id !== null) {
      byTransactionId.set(t.id, categoriesById.get(t.category_id) ?? null);
      continue;
    }
    const account: AccountRow | undefined = input.accountsById.get(t.account_id);
    if (!account) throw new Error(`account ${t.account_id} of transaction ${t.id} is not loaded`);
    const candidate: Candidate = toCandidate(t, account);
    const hit: CompiledCategory | undefined = compiled.find((c: CompiledCategory) =>
      candidateMatches(c, candidate),
    );
    byTransactionId.set(t.id, hit?.category ?? null);
  }
  return { byTransactionId, invalidPatterns };
}
