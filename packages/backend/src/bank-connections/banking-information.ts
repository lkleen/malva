import type { BankAccountKind, TanMethodOption } from '@malva/shared/contracts/bank-connections';
import type { FintsBankAccount } from '../fints/fints-session';

/**
 * What `bank_connections.banking_information` holds: the session's opaque BPD/UPD (`bpd`, handed
 * back to the next session) and, readable without a bank dialog, the TAN methods and accounts of
 * the last synchronization, for the settings dialog (`GET /:id/tan-methods`, `GET /:id/accounts`).
 */
export interface StoredBankingInformation {
  readonly bpd: unknown;
  readonly tanMethods: readonly TanMethodOption[];
  readonly accounts: readonly FintsBankAccount[];
}

const ACCOUNT_KINDS: readonly BankAccountKind[] = [
  'checking',
  'savings',
  'credit_card',
  'securities',
  'loan',
  'other',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isTanMethod(value: unknown): value is TanMethodOption {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['name'] === 'string' &&
    typeof value['decoupled'] === 'boolean' &&
    Array.isArray(value['media']) &&
    value['media'].every((medium: unknown): boolean => typeof medium === 'string') &&
    typeof value['media_required'] === 'boolean' &&
    typeof value['supported'] === 'boolean'
  );
}

function isBankAccount(value: unknown): value is FintsBankAccount {
  return (
    isRecord(value) &&
    typeof value['accountNumber'] === 'string' &&
    isNullableString(value['subaccount']) &&
    isNullableString(value['iban']) &&
    isNullableString(value['bic']) &&
    isNullableString(value['name']) &&
    typeof value['holderName'] === 'string' &&
    typeof value['currency'] === 'string' &&
    ACCOUNT_KINDS.includes(value['kind'] as BankAccountKind) &&
    typeof value['syncable'] === 'boolean'
  );
}

/** Reads the stored JSON; throws when it is not what `StoredBankingInformation` describes. */
export function readBankingInformation(stored: unknown): StoredBankingInformation {
  if (
    !isRecord(stored) ||
    !('bpd' in stored) ||
    !Array.isArray(stored['tanMethods']) ||
    !stored['tanMethods'].every(isTanMethod) ||
    !Array.isArray(stored['accounts']) ||
    !stored['accounts'].every(isBankAccount)
  ) {
    throw new Error('The stored banking information has an unexpected shape');
  }
  return {
    bpd: stored['bpd'],
    tanMethods: stored['tanMethods'],
    accounts: stored['accounts'],
  };
}
