import { describe, expect, it } from 'vitest';
import { parseCamt } from './camt-parser';
import type { ParsedStatement, StatementEntry } from './statement';
import { StatementError } from './statement';
import {
  CAMT_052_V02,
  CAMT_052_V08,
  CAMT_053_V02,
  CAMT_053_V08,
  CAMT_053_V13,
  CAMT_053_WITHOUT_VALUE_DATE,
  CAMT_054,
  MT940_TEXT,
} from './testing/camt-fixtures';

function parse(xml: string): ParsedStatement[] {
  return parseCamt({ name: 'upload.xml', xml });
}

function parseError(xml: string): StatementError {
  try {
    parseCamt({ name: 'broken.xml', xml });
  } catch (error: unknown) {
    if (error instanceof StatementError) return error;
    throw error;
  }
  throw new Error('parseCamt did not throw');
}

describe('parseCamt', () => {
  describe('camt.052.001.02', () => {
    const [report]: ParsedStatement[] = parse(CAMT_052_V02);

    it('reads the account, kind, period and opening balance', () => {
      expect(report.kind).toBe('report');
      expect(report.account).toEqual({
        iban: 'DE00123456789012345678',
        bic: 'TESTDEFFXXX',
        holderName: 'Erika Mustermann',
        currency: 'EUR',
      });
      expect(report.from).toBe('2026-03-04');
      expect(report.to).toBe('2026-03-06');
      expect(report.openingBalance).toEqual({ amount: 1000, date: '2026-03-03' });
      expect(report.closingBalance).toBeNull();
    });

    it('maps a booked direct debit to the creditor side', () => {
      const expected: StatementEntry = {
        booking_date: '2026-03-04',
        value_date: '2026-03-04',
        amount: -49.99,
        balance: 950.01,
        counterparty_name: 'Musterstrom GmbH',
        counterparty_name2: null,
        counterparty_account: 'DE11520513735120710131',
        counterparty_bank_code: 'MUSTDEFFXXX',
        purpose: 'Abschlag Maerz 2026 Kundennr 4711',
        booking_text: 'Lastschrift',
        transaction_code: 'NDDT+105+9248+997',
        end_to_end_id: 'E2E-0001',
        purpose_code: 'ELEC',
        customer_reference: null,
        mandate_id: 'MANDATE-42',
        creditor_id: 'DE98ZZZ09999999999',
        pending: false,
        bank_reference: 'BANKREF-0001',
      };
      expect(report.entries[0]).toEqual(expected);
    });

    it('maps a pending credit without BookgDt to the debtor side', () => {
      const entry: StatementEntry = report.entries[1];
      expect(entry.pending).toBe(true);
      expect(entry.booking_date).toBe('2026-03-06');
      expect(entry.value_date).toBe('2026-03-06');
      expect(entry.amount).toBe(250);
      expect(entry.balance).toBeNull();
      expect(entry.counterparty_name).toBe('Max Beispiel');
      expect(entry.counterparty_account).toBe('DE22100100100123456789');
      expect(entry.end_to_end_id).toBeNull();
      expect(entry.booking_text).toBeNull();
      expect(entry.bank_reference).toBeNull();
    });
  });

  describe('camt.052.001.08', () => {
    const [report]: ParsedStatement[] = parse(CAMT_052_V08);

    it('takes the currency from the first entry and the period from the booking dates', () => {
      expect(report.account).toEqual({
        iban: 'DE44500105175407324931',
        bic: 'TESTDEFFXXX',
        holderName: null,
        currency: 'EUR',
      });
      expect(report.from).toBe('2026-03-31');
      expect(report.to).toBe('2026-04-02');
      expect(report.openingBalance).toBeNull();
    });

    it('reads v08 status codes, Pty names, BICFI and DtTm dates', () => {
      const [booked, pending, credit]: readonly StatementEntry[] = report.entries;
      expect(booked).toMatchObject({
        booking_date: '2026-04-01',
        value_date: '2026-04-01',
        amount: -12.5,
        pending: false,
        counterparty_name: 'Beispiel Baeckerei',
        counterparty_account: '0001234567',
        counterparty_bank_code: 'BEISDEFFXXX',
        booking_text: 'Kartenzahlung girocard',
        end_to_end_id: 'E2E-0008',
        mandate_id: null,
        bank_reference: 'TX-REF-0008',
      });
      expect(pending).toMatchObject({ amount: -5, pending: true });
      expect(credit).toMatchObject({
        amount: 100,
        counterparty_name: 'Max Beispiel',
        counterparty_bank_code: 'BEISDEFFXXX',
        purpose: null,
      });
    });

    it('leaves every balance empty without an opening balance', () => {
      expect(report.entries.map((entry: StatementEntry) => entry.balance)).toEqual([
        null,
        null,
        null,
      ]);
    });
  });

  describe('camt.053.001.02', () => {
    const statements: ParsedStatement[] = parse(CAMT_053_V02);

    it('returns one statement per Stmt', () => {
      expect(statements).toHaveLength(2);
      expect(statements.map((statement: ParsedStatement) => statement.account.iban)).toEqual([
        'DE00123456789012345678',
        'DE55100100100000000002',
      ]);
      expect(statements[1]).toMatchObject({
        kind: 'statement',
        from: '2026-01-01',
        to: '2026-01-31',
        openingBalance: null,
        closingBalance: null,
        entries: [],
      });
      expect(statements[1].account.currency).toBe('USD');
    });

    it('reads the period and the signed balances', () => {
      const statement: ParsedStatement = statements[0];
      expect(statement.from).toBe('2026-01-01');
      expect(statement.to).toBe('2026-01-31');
      expect(statement.openingBalance).toEqual({ amount: -10.1, date: '2025-12-31' });
      expect(statement.closingBalance).toEqual({ amount: 2079.8, date: '2026-01-31' });
    });

    it('computes the running balance from the opening balance', () => {
      expect(statements[0].entries.map((entry: StatementEntry) => entry.balance)).toEqual([
        2489.9, 2079.8,
      ]);
    });

    it('falls back to the transaction AcctSvcrRef when the entry one is NOTPROVIDED', () => {
      const [credit, debit]: readonly StatementEntry[] = statements[0].entries;
      expect(credit.bank_reference).toBe('TX-REF-0101');
      expect(credit.counterparty_name).toBe('Beispiel AG');
      expect(credit.creditor_id).toBeNull();
      expect(debit.bank_reference).toBe('BANKREF-0102');
      expect(debit.value_date).toBe('2026-01-21');
      expect(debit.counterparty_name).toBeNull();
    });
  });

  describe('camt.053.001.08', () => {
    const [statement]: ParsedStatement[] = parse(CAMT_053_V08);

    it('reads prefixed elements, the Amt currency and the period from the entries', () => {
      expect(statement.kind).toBe('statement');
      expect(statement.account).toEqual({
        iban: 'DE00123456789012345678',
        bic: null,
        holderName: 'Erika & Max Mustermann',
        currency: 'EUR',
      });
      expect(statement.from).toBe('2026-04-28');
      expect(statement.to).toBe('2026-04-30');
      expect(statement.openingBalance).toEqual({ amount: 0.3, date: '2026-04-27' });
    });

    it('rounds the running balance to cents and reads the v08 creditor id', () => {
      expect(statement.entries.map((entry: StatementEntry) => entry.balance)).toEqual([0.2, 0]);
      expect(statement.entries[1].creditor_id).toBe('DE77ZZZ00000000001');
      expect(statement.entries[1].counterparty_name).toBe('Musterverein e.V.');
    });
  });

  describe('errors', () => {
    it.each([
      ['garbage text', 'this is not xml', 'invalid-xml'],
      ['an MT940 text export', MT940_TEXT, 'invalid-xml'],
      ['unclosed tags', '<Document><BkToCstmrStmt></Document>', 'invalid-xml'],
      ['a camt.054 notification', CAMT_054, 'unsupported-format'],
      ['a camt.053 version outside 02–08', CAMT_053_V13, 'unsupported-format'],
      ['a non-CAMT XML document', '<pain><x>1</x></pain>', 'unsupported-format'],
      ['an entry without ValDt', CAMT_053_WITHOUT_VALUE_DATE, 'invalid-statement'],
      [
        'a statement without IBAN',
        CAMT_053_V02.replace('<IBAN>DE00123456789012345678</IBAN>', '<Othr><Id>1</Id></Othr>'),
        'invalid-statement',
      ],
      [
        'an invalid CdtDbtInd',
        CAMT_053_V02.replace(
          '<CdtDbtInd>DBIT</CdtDbtInd>\n        <Sts>',
          '<CdtDbtInd>X</CdtDbtInd><Sts>',
        ),
        'invalid-statement',
      ],
      [
        'a booked entry without BookgDt',
        CAMT_053_V02.replace('<BookgDt><Dt>2026-01-20</Dt></BookgDt>', ''),
        'invalid-statement',
      ],
      [
        'an INFO entry',
        CAMT_053_V02.replace('<Sts>BOOK</Sts>', '<Sts>INFO</Sts>'),
        'invalid-statement',
      ],
      [
        'a statement without any currency',
        CAMT_053_V02.replace('<Ccy>USD</Ccy>', ''),
        'invalid-statement',
      ],
    ])('rejects %s', (_label: string, xml: string, code: string) => {
      const error: StatementError = parseError(xml);
      expect(error.code).toBe(code);
      expect(error.file).toBe('broken.xml');
    });
  });
});
