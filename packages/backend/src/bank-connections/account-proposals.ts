import type { AccountRow, AccountType } from '@malva/shared/contracts/accounts';
import type { BankAccountProposal } from '@malva/shared/contracts/bank-connections';
import type { FintsAccountRef, FintsBankAccount } from '../fints/fints-session';

/**
 * The bank's accounts of a login as the wizard and the settings dialog list them: one entry per
 * bank account (decision 6), matched to a Malva account and with a suggested type.
 */

/** `<account number>/<sub-account>`: a bank account's key within its login. */
export function bankAccountKey(account: FintsAccountRef): string {
  return `${account.accountNumber}/${account.subaccount ?? ''}`;
}

/**
 * One entry per key, in the bank's order: banks may list an account twice (comdirect lists its
 * Visa card twice). The first entry wins; a later one only fills in an IBAN the first lacks.
 */
export function dedupeBankAccounts(accounts: readonly FintsBankAccount[]): FintsBankAccount[] {
  const byKey: Map<string, FintsBankAccount> = new Map<string, FintsBankAccount>();
  for (const account of accounts) {
    const key: string = bankAccountKey(account);
    const seen: FintsBankAccount | undefined = byKey.get(key);
    if (seen === undefined) byKey.set(key, account);
    else if (seen.iban === null && account.iban !== null) {
      byKey.set(key, { ...seen, iban: account.iban, bic: seen.bic ?? account.bic });
    }
  }
  return [...byKey.values()];
}

/** A card number: 15–19 digits, possibly masked with `X` or `*` and grouped by spaces. */
const CARD_NUMBER = /^[0-9][0-9Xx*]{14,18}$/;
const CARD_NAME = /visa|master\s?card|kredit\s?karte|credit\s?card|amex|american express/i;

/**
 * A suggestion for the type of a new Malva account. The bank's kind when it reports one; for the
 * usual `other` ("Miscellaneous") only a card number or card product name suggests a credit card,
 * anything else suggests nothing — the user decides.
 */
export function suggestAccountType(account: FintsBankAccount): AccountType | null {
  if (account.kind !== 'other') return account.kind;
  const number: string = account.accountNumber.replace(/\s/g, '');
  if (CARD_NUMBER.test(number) || CARD_NAME.test(account.name ?? '')) return 'credit_card';
  return null;
}

function normalizeIban(iban: string): string {
  return iban.replace(/\s/g, '').toUpperCase();
}

function normalizeNumber(accountNumber: string): string {
  return accountNumber.replace(/\s/g, '').replace(/^0+/, '');
}

/**
 * Whether `row` stands for the bank's `account`: the same IBAN, or for an account without one, a link
 * to the same bank account number.
 */
export function isSameBankAccount(account: FintsBankAccount, row: AccountRow): boolean {
  if (account.iban !== null) {
    return row.iban !== null && normalizeIban(row.iban) === normalizeIban(account.iban);
  }
  return (
    row.bank_account_number === account.accountNumber && row.bank_subaccount === account.subaccount
  );
}

export interface MatchParams {
  readonly accounts: readonly FintsBankAccount[];
  /** Malva's accounts (`AccountRepository.list`). */
  readonly malvaAccounts: readonly AccountRow[];
  /** The connection the accounts belong to; `null` during the setup (no connection yet). */
  readonly connectionId: number | null;
}

type Matcher = (account: FintsBankAccount, row: AccountRow) => boolean;

/**
 * The Malva account of each bank account, in three passes so a stronger match is never taken by a
 * weaker one: the account already linked to it at this connection, then the same IBAN, then the
 * same account number (a Depot shares its number with the checking account). Each Malva account
 * is proposed once; accounts linked to another connection never (they cannot be linked twice).
 */
function matchAccounts(
  accounts: readonly FintsBankAccount[],
  params: MatchParams,
): (number | null)[] {
  const linkedHere: Matcher = (account: FintsBankAccount, row: AccountRow): boolean =>
    row.bank_connection_id !== null &&
    row.bank_connection_id === params.connectionId &&
    row.bank_account_number === account.accountNumber &&
    row.bank_subaccount === account.subaccount;
  const sameIban: Matcher = (account: FintsBankAccount, row: AccountRow): boolean =>
    row.bank_connection_id === null &&
    account.iban !== null &&
    row.iban !== null &&
    normalizeIban(row.iban) === normalizeIban(account.iban);
  const sameNumber: Matcher = (account: FintsBankAccount, row: AccountRow): boolean =>
    row.bank_connection_id === null &&
    normalizeNumber(row.account_number) === normalizeNumber(account.accountNumber);
  const matches: (number | null)[] = accounts.map((): number | null => null);
  const used: Set<number> = new Set<number>();
  for (const matcher of [linkedHere, sameIban, sameNumber]) {
    accounts.forEach((account: FintsBankAccount, index: number): void => {
      if (matches[index] !== null) return;
      const row: AccountRow | undefined = params.malvaAccounts.find(
        (candidate: AccountRow): boolean => !used.has(candidate.id) && matcher(account, candidate),
      );
      if (row === undefined) return;
      matches[index] = row.id;
      used.add(row.id);
    });
  }
  return matches;
}

/** The proposals for `params.accounts`, deduplicated, in the bank's order. */
export function buildProposals(params: MatchParams): BankAccountProposal[] {
  const accounts: FintsBankAccount[] = dedupeBankAccounts(params.accounts);
  const matches: (number | null)[] = matchAccounts(accounts, params);
  return accounts.map((account: FintsBankAccount, index: number): BankAccountProposal => ({
    key: bankAccountKey(account),
    iban: account.iban,
    account_number: account.accountNumber,
    subaccount: account.subaccount,
    name: account.name,
    holder_name: account.holderName,
    currency: account.currency,
    kind: account.kind,
    syncable: account.syncable,
    account_id: matches[index] ?? null,
    suggested_type: suggestAccountType(account),
  }));
}
