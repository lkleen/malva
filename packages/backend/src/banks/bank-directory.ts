import type { BankDirectoryEntry } from '@malva/shared/contracts/bank-connections';
import bankDirectoryData from './bundesbank-banks.json';
import { KNOWN_BANK_SERVERS } from './known-servers';
import type { KnownBankServer } from './known-servers';

/** One head office of the Bundesbank BLZ list, as `generate-bank-directory.mts` writes it. */
export interface BankDirectoryRecord {
  readonly bank_code: string;
  readonly name: string;
  readonly city: string | null;
  readonly bic: string | null;
}

/** The most results a search returns. */
export const MAX_BANK_SEARCH_RESULTS: number = 20;

/** Lower case without diacritics, so `Köln` is found by `koln` and `KOLN`. */
export function normalizeSearchText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss').toLowerCase().trim();
}

interface IndexedBank {
  readonly entry: BankDirectoryEntry;
  readonly name: string;
  readonly bic: string;
}

/** Searches the banks of the Bundesbank list by name, BLZ prefix or BIC prefix. */
export class BankDirectory {
  private readonly banks: readonly IndexedBank[];

  constructor(
    records: readonly BankDirectoryRecord[],
    servers: readonly KnownBankServer[] = KNOWN_BANK_SERVERS,
  ) {
    this.banks = records.map((record: BankDirectoryRecord): IndexedBank => ({
      entry: {
        bank_code: record.bank_code,
        name: record.name,
        city: record.city,
        bic: record.bic,
        server_url:
          servers.find((server: KnownBankServer): boolean => server.bank_code === record.bank_code)
            ?.server_url ?? null,
      },
      name: normalizeSearchText(record.name),
      bic: (record.bic ?? '').toLowerCase(),
    }));
  }

  /** At most `MAX_BANK_SEARCH_RESULTS`; names starting with the query first, then by name. */
  search(query: string): BankDirectoryEntry[] {
    const needle: string = normalizeSearchText(query);
    if (needle === '') throw new Error('A bank search needs a query');
    const hits: IndexedBank[] = this.banks.filter(
      (bank: IndexedBank): boolean =>
        bank.name.includes(needle) ||
        bank.entry.bank_code.startsWith(needle) ||
        bank.bic.startsWith(needle),
    );
    hits.sort((a: IndexedBank, b: IndexedBank): number => {
      const rankA: number = a.name.startsWith(needle) ? 0 : 1;
      const rankB: number = b.name.startsWith(needle) ? 0 : 1;
      return rankA - rankB || a.name.localeCompare(b.name, 'de');
    });
    return hits
      .slice(0, MAX_BANK_SEARCH_RESULTS)
      .map((bank: IndexedBank): BankDirectoryEntry => bank.entry);
  }
}

/** The directory of the shipped `bundesbank-banks.json`. */
export function loadBankDirectory(): BankDirectory {
  return new BankDirectory(bankDirectoryData as readonly BankDirectoryRecord[]);
}
