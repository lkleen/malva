import type { AccountRow, AccountType } from '@malva/shared/contracts/accounts';
import { hashText } from './random';

export type AccountKey = 'giro' | 'tagesgeld' | 'kreditkarte' | 'gemeinschaft' | 'baufi';

/**
 * Invented bank: a BLZ starting with 0 is never assigned in Germany, and an IBAN with check
 * digits `00` is never valid, so nothing here can collide with a real account.
 */
export const DEMO_BLZ: string = '09912345';
export const DEMO_BIC: string = 'TSTBDEX0XXX';

interface AccountDef {
  readonly id: number;
  readonly kontonummer: string;
  readonly holder: string;
  readonly bezeichnung: string;
  readonly kategorie: string;
  readonly type: AccountType;
  /** Balance before the first booking, in cents. */
  readonly openingCents: number;
}

export const ACCOUNTS: Record<AccountKey, AccountDef> = {
  giro: {
    id: 1,
    kontonummer: '0004711001',
    holder: 'Tobias Testmann',
    bezeichnung: 'Girokonto',
    type: 'checking',
    kategorie: 'Privat',
    openingCents: 124_317,
  },
  tagesgeld: {
    id: 2,
    kontonummer: '0004711002',
    holder: 'Tobias Testmann',
    bezeichnung: 'Tagesgeld',
    type: 'savings',
    kategorie: 'Sparen',
    openingCents: 820_000,
  },
  kreditkarte: {
    id: 3,
    kontonummer: '0004711003',
    holder: 'Tobias Testmann',
    bezeichnung: 'Kreditkarte',
    type: 'credit_card',
    kategorie: 'Privat',
    openingCents: 0,
  },
  gemeinschaft: {
    id: 4,
    kontonummer: '0004711004',
    holder: 'Tobias und Sabine Testmann',
    bezeichnung: 'Gemeinschaftskonto',
    type: 'checking',
    kategorie: 'Gemeinsam',
    openingCents: 0,
  },
  baufi: {
    id: 5,
    kontonummer: '0004711005',
    holder: 'Tobias und Sabine Testmann',
    bezeichnung: 'Baufinanzierung Altbau',
    type: 'loan',
    kategorie: 'Gemeinsam',
    openingCents: 0,
  },
};

export const ACCOUNT_KEYS: readonly AccountKey[] = Object.keys(ACCOUNTS) as AccountKey[];

export function demoIban(kontonummer: string): string {
  return `DE00${DEMO_BLZ}${kontonummer}`;
}

/** A clearly fake, but stable IBAN for a counterparty, derived from its name. */
export function counterpartyIban(name: string): string {
  const digits: string = String(hashText(name)).padStart(10, '0').slice(-10);
  const blz: string = String(hashText(`blz:${name}`) % 10_000_000).padStart(8, '0');
  return `DE00${blz}${digits}`;
}

export interface FinalBalances {
  readonly cents: Record<AccountKey, number>;
  /** `YYYY-MM-DD`, the last day with data. */
  readonly date: string;
}

export function buildAccounts(balances: FinalBalances): AccountRow[] {
  return ACCOUNT_KEYS.map((key: AccountKey): AccountRow => {
    const def: AccountDef = ACCOUNTS[key];
    const balance: number = balances.cents[key] / 100;
    return {
      id: def.id,
      holder_name: def.holder,
      label: def.bezeichnung,
      account_number: def.kontonummer,
      iban: demoIban(def.kontonummer),
      bic: DEMO_BIC,
      currency: 'EUR',
      balance,
      balance_date: balances.date,
      category: def.kategorie,
      type: def.type,
      bank_connection_id: null,
      bank_account_number: null,
      bank_subaccount: null,
    };
  });
}
