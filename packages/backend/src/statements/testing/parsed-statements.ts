import type { ParsedStatement, StatementEntry } from '../statement';

/** A made-up IBAN, upper case without spaces as the parser delivers it. */
export const TEST_IBAN: string = 'DE02120300000000202051';

/** A booked entry; override only what a test cares about. */
export function entry(overrides: Partial<StatementEntry> = {}): StatementEntry {
  return {
    booking_date: '2026-03-02',
    value_date: '2026-03-02',
    amount: -12.5,
    balance: null,
    counterparty_name: 'Bakery',
    counterparty_name2: null,
    counterparty_account: 'DE89370400440532013000',
    counterparty_bank_code: 'COBADEFFXXX',
    purpose: 'Bread',
    booking_text: 'SEPA-Basislastschrift',
    transaction_code: '105',
    end_to_end_id: null,
    purpose_code: null,
    customer_reference: null,
    mandate_id: null,
    creditor_id: null,
    pending: false,
    bank_reference: null,
    ...overrides,
  };
}

/** A camt.053 statement of `TEST_IBAN` for March 2026; override only what a test cares about. */
export function statement(overrides: Partial<ParsedStatement> = {}): ParsedStatement {
  return {
    account: {
      iban: TEST_IBAN,
      bic: 'TESTDEFFXXX',
      holderName: 'Erika Mustermann',
      currency: 'EUR',
    },
    kind: 'statement',
    from: '2026-03-01',
    to: '2026-03-31',
    openingBalance: null,
    closingBalance: null,
    entries: [],
    ...overrides,
  };
}
