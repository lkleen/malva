import type { AccountRow } from '@malva/shared/contracts/accounts';
import type {
  TransactionColumn,
  TransactionRow,
  TransactionsResponse,
} from '@malva/shared/contracts/transactions';

/** A fully populated transaction; override only what a test cares about. */
export function transaction(overrides: Partial<TransactionRow> = {}): TransactionRow {
  return {
    id: 1,
    account_id: 1,
    counterparty_account: null,
    counterparty_bank_code: null,
    counterparty_name: null,
    counterparty_name2: null,
    amount: -12.5,
    purpose: null,
    booking_date: '2026-09-01',
    value_date: '2026-09-01',
    balance: null,
    booking_text: null,
    transaction_code: null,
    end_to_end_id: null,
    comment: null,
    purpose_code: null,
    customer_reference: null,
    mandate_id: null,
    creditor_id: null,
    category_id: null,
    pending: false,
    bank_reference: null,
    ...overrides,
  };
}

/** Encodes rows the way `GET /api/transactions` sends them (column names once, value arrays). */
export function transactionsResponse(rows: TransactionRow[]): TransactionsResponse {
  const columns: TransactionColumn[] = Object.keys(transaction()) as TransactionColumn[];
  return {
    columns,
    rows: rows.map((row: TransactionRow) =>
      columns.map((column: TransactionColumn) => row[column]),
    ),
  };
}

/** A fully populated account; override only what a test cares about. */
export function account(overrides: Partial<AccountRow> = {}): AccountRow {
  return {
    id: 1,
    account_number: '12345678',
    holder_name: 'Jane Doe',
    label: 'Checking',
    currency: 'EUR',
    balance: 100,
    balance_date: null,
    bank_connection_id: null,
    bank_account_number: null,
    bank_subaccount: null,
    iban: null,
    bic: 'TESTDEFF',
    category: null,
    type: null,
    ...overrides,
  };
}
