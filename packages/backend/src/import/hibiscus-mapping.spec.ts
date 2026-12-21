import { describe, expect, it } from 'vitest';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import {
  categoryColor,
  categoryKind,
  HibiscusDataError,
  joinPurpose,
  mapAccounts,
  mapCategories,
  mapTaxSections,
  mapTaxTags,
  mapTransactions,
  mapUserSettings,
  roundToCents,
} from './hibiscus-mapping';
import type { HibiscusUserSettingRow, Mapped, TransactionReferences } from './hibiscus-mapping';
import { konto, umsatz, umsatztyp } from './testing/hibiscus-fixtures';

describe('roundToCents', () => {
  it.each([
    [12.345678, 12.35],
    [-3.14159, -3.14],
    [0.1 + 0.2, 0.3],
    [-0.001, 0],
    [1234.5, 1234.5],
  ])('rounds %f to %f', (value: number, expected: number) => {
    expect(roundToCents(value)).toBe(expected);
  });

  it('never returns -0', () => {
    expect(Object.is(roundToCents(-0.004), 0)).toBe(true);
  });
});

describe('mapAccounts', () => {
  it('maps every column and rounds the balance', () => {
    expect(
      mapAccounts([
        konto({
          id: 7,
          kontonummer: '123456',
          name: 'Max',
          bezeichnung: 'Girokonto',
          waehrung: 'EUR',
          saldo: 1000.005001,
          saldo_datum: '2026-03-31 18:04:12',
          iban: 'DE02120300000000202051',
          bic: 'BYLADEM1001',
          kategorie: 'Privat',
        }),
      ]),
    ).toEqual([
      {
        id: 7,
        holder_name: 'Max',
        label: 'Girokonto',
        account_number: '123456',
        iban: 'DE02120300000000202051',
        bic: 'BYLADEM1001',
        currency: 'EUR',
        balance: 1000.01,
        balance_date: '2026-03-31',
        category: 'Privat',
        type: null,
        bank_connection_id: null,
        bank_account_number: null,
        bank_subaccount: null,
      },
    ]);
  });

  it('keeps a null balance and balance date null', () => {
    const [account] = mapAccounts([konto({ id: 1, saldo: null, saldo_datum: null })]);
    expect(account?.balance).toBeNull();
    expect(account?.balance_date).toBeNull();
  });
});

describe('categoryKind', () => {
  it.each([
    [0, 'expense'],
    [1, 'income'],
    [2, null],
    [null, null],
    [-1, null],
  ])('maps umsatztyp %s to %s', (umsatztypValue: number | null, kind: string | null) => {
    expect(categoryKind(umsatztypValue)).toBe(kind);
  });
});

describe('categoryColor', () => {
  it('converts "r,g,b" to lower-case #rrggbb', () => {
    expect(categoryColor('255,0,171', 1)).toBe('#ff00ab');
    expect(categoryColor(' 1, 2 ,3 ', 1)).toBe('#010203');
  });

  it('lower-cases #RRGGBB', () => {
    expect(categoryColor('#A1B2C3', 1)).toBe('#a1b2c3');
  });

  it.each(['256,0,0', '1,2', '1,2,3,4', 'red', '#abc', '1.5,2,3', '', '-1,2,3'])(
    'answers null for the unparsable %j',
    (color: string) => {
      expect(categoryColor(color, 1)).toBeNull();
    },
  );

  it('answers null unless customcolor is 1', () => {
    expect(categoryColor('255,0,0', 0)).toBeNull();
    expect(categoryColor('#ff0000', null)).toBeNull();
    expect(categoryColor('255,0,0', 2)).toBeNull();
  });

  it('answers null for a null colour', () => {
    expect(categoryColor(null, 1)).toBeNull();
  });
});

describe('mapCategories', () => {
  it('maps every column', () => {
    const result: Mapped<CategoryRow> = mapCategories(
      [
        umsatztyp({ id: 1 }),
        umsatztyp({
          id: 2,
          name: 'Food',
          nummer: '4711',
          pattern: 'REWE,EDEKA',
          isregex: 1,
          umsatztyp: 0,
          parent_id: 1,
          color: '0,128,255',
          customcolor: 1,
          kommentar: 'groceries',
          konto_id: 5,
          konto_kategorie: 'Privat',
          flags: 1,
        }),
      ],
      new Set([5]),
    );
    expect(result.skippedReferences).toBe(0);
    expect(result.rows[1]).toEqual({
      id: 2,
      name: 'Food',
      parent_id: 1,
      number: '4711',
      pattern: 'REWE,EDEKA',
      is_regex: true,
      kind: 'expense',
      color: '#0080ff',
      comment: 'groceries',
      account_id: 5,
      account_category: 'Privat',
      skip_in_reports: true,
    });
  });

  it('reads is_regex only from isregex = 1', () => {
    const rows: CategoryRow[] = mapCategories(
      [umsatztyp({ id: 1, isregex: 0 }), umsatztyp({ id: 2, isregex: null })],
      new Set(),
    ).rows;
    expect(rows.map((row: CategoryRow) => row.is_regex)).toEqual([false, false]);
  });

  it('reads skip_in_reports from flag bit 1 only', () => {
    const rows: CategoryRow[] = mapCategories(
      [
        umsatztyp({ id: 1, flags: 2 }),
        umsatztyp({ id: 2, flags: 3 }),
        umsatztyp({ id: 3, flags: null }),
      ],
      new Set(),
    ).rows;
    expect(rows.map((row: CategoryRow) => row.skip_in_reports)).toEqual([false, true, false]);
  });

  it('nulls and counts dangling parent and account references', () => {
    const result: Mapped<CategoryRow> = mapCategories(
      [umsatztyp({ id: 1, parent_id: 99, konto_id: 42 }), umsatztyp({ id: 2, konto_id: 5 })],
      new Set([5]),
    );
    expect(result.rows[0]?.parent_id).toBeNull();
    expect(result.rows[0]?.account_id).toBeNull();
    expect(result.rows[1]?.account_id).toBe(5);
    expect(result.skippedReferences).toBe(2);
  });
});

describe('joinPurpose', () => {
  it('joins the parts without a separator, skipping nulls', () => {
    expect(joinPurpose({ zweck: 'A', zweck2: null, zweck3: 'C' })).toBe('AC');
    expect(joinPurpose({ zweck: 'Miete ', zweck2: 'Januar', zweck3: null })).toBe('Miete Januar');
  });

  it('answers null when every part is null or empty', () => {
    expect(joinPurpose({ zweck: null, zweck2: null, zweck3: null })).toBeNull();
    expect(joinPurpose({ zweck: '', zweck2: null, zweck3: '' })).toBeNull();
  });
});

describe('mapTransactions', () => {
  const references: TransactionReferences = { accountIds: new Set([1]), categoryIds: new Set([3]) };

  it('maps every column', () => {
    const result: Mapped<TransactionRow> = mapTransactions(
      [
        umsatz({
          id: 10,
          konto_id: 1,
          empfaenger_konto: 'DE89370400440532013000',
          empfaenger_blz: 'COBADEFFXXX',
          empfaenger_name: 'Landlord',
          empfaenger_name2: 'GmbH',
          betrag: -850.004,
          zweck: 'Rent',
          zweck2: ' Jan',
          zweck3: null,
          datum: '2026-01-02',
          valuta: '2026-01-03',
          saldo: 1234.567,
          art: 'Dauerauftrag',
          gvcode: '117',
          endtoendid: 'E2E',
          purposecode: 'RINP',
          customerref: 'CREF',
          mandateid: 'M-1',
          creditorid: 'DE98ZZZ09999999999',
          kommentar: 'note',
          umsatztyp_id: 3,
          flags: 2,
        }),
      ],
      references,
    );
    expect(result.skippedReferences).toBe(0);
    expect(result.rows).toEqual([
      {
        id: 10,
        account_id: 1,
        booking_date: '2026-01-02',
        value_date: '2026-01-03',
        amount: -850,
        balance: 1234.57,
        counterparty_name: 'Landlord',
        counterparty_name2: 'GmbH',
        counterparty_account: 'DE89370400440532013000',
        counterparty_bank_code: 'COBADEFFXXX',
        purpose: 'Rent Jan',
        booking_text: 'Dauerauftrag',
        transaction_code: '117',
        end_to_end_id: 'E2E',
        purpose_code: 'RINP',
        customer_reference: 'CREF',
        mandate_id: 'M-1',
        creditor_id: 'DE98ZZZ09999999999',
        comment: 'note',
        category_id: 3,
        pending: true,
        bank_reference: null,
      },
    ]);
  });

  it('reads pending from flag bit 2 only', () => {
    const rows: TransactionRow[] = mapTransactions(
      [
        umsatz({ id: 1, konto_id: 1, flags: 1 }),
        umsatz({ id: 2, konto_id: 1, flags: 2 }),
        umsatz({ id: 3, konto_id: 1, flags: 6 }),
        umsatz({ id: 4, konto_id: 1, flags: null }),
      ],
      references,
    ).rows;
    expect(rows.map((row: TransactionRow) => row.pending)).toEqual([false, true, true, false]);
  });

  it('stores an all-null purpose as null', () => {
    const rows: TransactionRow[] = mapTransactions(
      [umsatz({ id: 1, konto_id: 1 })],
      references,
    ).rows;
    expect(rows[0]?.purpose).toBeNull();
  });

  it('nulls and counts a dangling category reference', () => {
    const result: Mapped<TransactionRow> = mapTransactions(
      [umsatz({ id: 1, konto_id: 1, umsatztyp_id: 99 })],
      references,
    );
    expect(result.rows[0]?.category_id).toBeNull();
    expect(result.skippedReferences).toBe(1);
  });

  it('cuts a DATETIME to its date and falls back to datum without valuta', () => {
    const rows: TransactionRow[] = mapTransactions(
      [umsatz({ id: 1, konto_id: 1, datum: '2026-03-04 00:00:00', valuta: null })],
      references,
    ).rows;
    expect(rows[0]?.booking_date).toBe('2026-03-04');
    expect(rows[0]?.value_date).toBe('2026-03-04');
  });

  it('throws for a transaction of a missing account', () => {
    expect(() => mapTransactions([umsatz({ id: 1, konto_id: 2 })], references)).toThrow(
      HibiscusDataError,
    );
  });

  it('throws for an unreadable date', () => {
    expect(() =>
      mapTransactions([umsatz({ id: 1, konto_id: 1, datum: '04.03.2026' })], references),
    ).toThrow(HibiscusDataError);
  });
});

describe('mapTaxSections', () => {
  it('skips St-0 and names a section without name after its code', () => {
    expect(
      mapTaxSections([
        {
          code: 'St-0',
          name: 'x',
          form: null,
          belongs: null,
          excludes: null,
          receipts: null,
          note: null,
        },
        {
          code: 'St-WK',
          name: null,
          form: null,
          belongs: null,
          excludes: null,
          receipts: null,
          note: null,
        },
        {
          code: 'St-AB',
          name: 'Ab',
          form: 'Anlage N',
          belongs: 'b',
          excludes: 'e',
          receipts: 'r',
          note: 'n',
        },
      ]),
    ).toEqual([
      {
        code: 'St-WK',
        name: 'St-WK',
        form: null,
        belongs: null,
        excludes: null,
        receipts: null,
        note: null,
      },
      {
        code: 'St-AB',
        name: 'Ab',
        form: 'Anlage N',
        belongs: 'b',
        excludes: 'e',
        receipts: 'r',
        note: 'n',
      },
    ]);
  });
});

describe('mapTaxTags', () => {
  it('keeps tags of known categories and sections (St-0 always), drops and counts the rest', () => {
    expect(
      mapTaxTags(
        [
          { category_id: 1, code: 'St-WK' },
          { category_id: 2, code: 'St-0' },
          { category_id: 3, code: 'St-WK' },
          { category_id: 1, code: 'St-XX' },
        ],
        { categoryIds: new Set([1, 2]), sectionCodes: new Set(['St-WK']) },
      ),
    ).toEqual({
      rows: [
        { category_id: 1, code: 'St-WK' },
        { category_id: 2, code: 'St-0' },
      ],
      skippedReferences: 2,
    });
  });
});

describe('mapUserSettings', () => {
  const presets: string = JSON.stringify([
    { id: 'p', kind: 'relative', unit: 'month', offset: 0, count: 1, name: null },
  ]);
  const densities: string = JSON.stringify({ categories: 'compact' });

  function setting(user: string, key: string, value: unknown): HibiscusUserSettingRow {
    return { user_name: user, setting_key: key, value };
  }

  it('takes the current user’s known, valid settings', () => {
    expect(
      mapUserSettings(
        [
          setting('alice', 'date-presets', presets),
          setting('alice', 'table-densities', densities),
          setting('alice', 'theme', '"dark"'),
          setting('bob', 'table-densities', JSON.stringify({ categories: 'spacious' })),
        ],
        'alice',
      ),
    ).toEqual([
      { key: 'date-presets', value: JSON.parse(presets) },
      { key: 'table-densities', value: { categories: 'compact' } },
    ]);
  });

  it('skips values that are not JSON or fail the schema', () => {
    expect(
      mapUserSettings(
        [
          setting('alice', 'date-presets', '{not json'),
          setting('alice', 'table-densities', JSON.stringify({ unknown: 'compact' })),
        ],
        'alice',
      ),
    ).toEqual([]);
  });

  it('accepts an already parsed value (MySQL JSON column)', () => {
    expect(
      mapUserSettings([setting('alice', 'table-densities', { categories: 'normal' })], 'alice'),
    ).toEqual([{ key: 'table-densities', value: { categories: 'normal' } }]);
  });

  it('falls back to the only user when no row is the current user’s', () => {
    expect(mapUserSettings([setting('lars', 'table-densities', densities)], 'alice')).toEqual([
      { key: 'table-densities', value: { categories: 'compact' } },
    ]);
  });

  it('takes nothing when no row matches and several users have rows', () => {
    expect(
      mapUserSettings(
        [setting('lars', 'table-densities', densities), setting('bob', 'date-presets', presets)],
        'alice',
      ),
    ).toEqual([]);
  });
});
