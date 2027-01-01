import type {
  BankAccountProposal,
  BankConnection,
  ConnectionSyncState,
} from '@malva/shared/contracts/bank-connections';

/** A bank connection for specs; override what the test is about. */
export function bankConnection(overrides: Partial<BankConnection> = {}): BankConnection {
  return {
    id: 1,
    bank_code: '12345678',
    bank_name: 'Testbank',
    server_url: 'https://bank.test/fints',
    login_name: 'jane',
    customer_id: null,
    tan_method: '902',
    tan_medium: null,
    has_pin: true,
    sync_interval: 'daily',
    paused_reason: null,
    consent_valid_until: null,
    last_sync_at: null,
    last_sync_status: null,
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

export function bankAccountProposal(
  overrides: Partial<BankAccountProposal> = {},
): BankAccountProposal {
  return {
    key: '100/',
    iban: 'DE89370400440532013000',
    account_number: '100',
    subaccount: null,
    name: 'Girokonto',
    holder_name: 'Jane Doe',
    currency: 'EUR',
    kind: 'checking',
    syncable: true,
    account_id: null,
    suggested_type: null,
    ...overrides,
  };
}

export function syncState(overrides: Partial<ConnectionSyncState> = {}): ConnectionSyncState {
  return { running: true, run_id: 7, challenge: null, messages: [], ...overrides };
}
