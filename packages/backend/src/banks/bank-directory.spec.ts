import { describe, expect, it } from 'vitest';
import type { BankDirectoryEntry } from '@malva/shared/contracts/bank-connections';
import { BankDirectory, loadBankDirectory, MAX_BANK_SEARCH_RESULTS } from './bank-directory';
import type { BankDirectoryRecord } from './bank-directory';

const RECORDS: readonly BankDirectoryRecord[] = [
  { bank_code: '20041144', name: 'comdirect bank', city: 'Quickborn', bic: 'COBADEHDXXX' },
  { bank_code: '37050198', name: 'Sparkasse KölnBonn', city: 'Köln', bic: 'COLSDE33XXX' },
  { bank_code: '10010010', name: 'Postbank', city: 'Berlin', bic: null },
  { bank_code: '50050201', name: 'Frankfurter Sparkasse', city: 'Frankfurt', bic: 'HELADEF1822' },
];

const directory: BankDirectory = new BankDirectory(RECORDS, [
  { bank_code: '20041144', server_url: 'https://fints.example.com/fints' },
]);

function codes(entries: readonly BankDirectoryEntry[]): string[] {
  return entries.map((entry: BankDirectoryEntry): string => entry.bank_code);
}

describe('BankDirectory.search', () => {
  it('finds a bank by a name fragment, ignoring case and diacritics', () => {
    expect(codes(directory.search('KOLNBONN'))).toEqual(['37050198']);
    expect(codes(directory.search('sparkasse'))).toEqual(['37050198', '50050201']);
  });

  it('finds a bank by BLZ prefix and by BIC prefix', () => {
    expect(codes(directory.search('2004'))).toEqual(['20041144']);
    expect(codes(directory.search('cobadeh'))).toEqual(['20041144']);
  });

  it('merges the known server URL, null for other banks', () => {
    expect(directory.search('comdirect')[0]?.server_url).toBe('https://fints.example.com/fints');
    expect(directory.search('postbank')[0]?.server_url).toBeNull();
    expect(directory.search('postbank')[0]?.bic).toBeNull();
  });

  it('lists names that start with the query first', () => {
    expect(codes(directory.search('sparkasse'))[0]).toBe('37050198');
  });

  it('returns at most 20 results', () => {
    const many: BankDirectoryRecord[] = Array.from(
      { length: 50 },
      (_: unknown, index: number): BankDirectoryRecord => ({
        bank_code: String(10000000 + index),
        name: `Volksbank ${index}`,
        city: null,
        bic: null,
      }),
    );
    expect(new BankDirectory(many, []).search('volksbank')).toHaveLength(MAX_BANK_SEARCH_RESULTS);
  });

  it('throws for an empty query', () => {
    expect(() => directory.search('  ')).toThrow();
  });
});

describe('loadBankDirectory', () => {
  it('serves comdirect with its known server', () => {
    expect(loadBankDirectory().search('20041144')).toEqual([
      {
        bank_code: '20041144',
        name: 'Commerzbank - GF comdirect',
        city: 'Quickborn',
        bic: 'COBADEHD044',
        server_url: 'https://fints.comdirect.de/fints',
      },
    ]);
  });
});
