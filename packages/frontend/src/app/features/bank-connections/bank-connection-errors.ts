import { HttpErrorResponse } from '@angular/common/http';
import type { BankConnectionErrorCode } from '@malva/shared/contracts/bank-connections';
import type { TranslationKey } from '../../core/models/translation.model';
import { type RequestFailure, traceIdOf } from '../../core/utils/trace-id';

/** The message of each error code; a `Record` so a new code cannot be forgotten here. */
export const BANK_CONNECTION_ERROR_KEYS: Record<BankConnectionErrorCode, TranslationKey> = {
  'demo-mode': 'bankConnections.error.demoMode',
  'not-found': 'bankConnections.error.notFound',
  conflict: 'bankConnections.error.conflict',
  busy: 'bankConnections.error.busy',
  'no-setup': 'bankConnections.error.noSetup',
  'wrong-step': 'bankConnections.error.wrongStep',
  'no-challenge': 'bankConnections.error.noChallenge',
  'pin-required': 'bankConnections.error.pinRequired',
  'pin-rejected': 'bankConnections.error.pinRejected',
  'login-rejected': 'bankConnections.error.loginRejected',
  'bank-refused': 'bankConnections.error.bankRefused',
  'bank-unreachable': 'bankConnections.error.bankUnreachable',
  'unsupported-tan-method': 'bankConnections.error.unsupportedTanMethod',
  'tan-expired': 'bankConnections.error.tanExpired',
  'fints-unavailable': 'bankConnections.error.fintsUnavailable',
  invalid: 'bankConnections.error.invalid',
  'unreadable-answer': 'bankConnections.error.unreadableAnswer',
  internal: 'bankConnections.error.failed',
};

/** Shown for a failure without a known code (network error, 500). */
export const BANK_CONNECTION_FAILED_KEY: TranslationKey = 'bankConnections.error.failed';

const CODES: readonly BankConnectionErrorCode[] = Object.keys(
  BANK_CONNECTION_ERROR_KEYS,
) as BankConnectionErrorCode[];

export function isBankConnectionErrorCode(value: unknown): value is BankConnectionErrorCode {
  return CODES.some((code: BankConnectionErrorCode): boolean => code === value);
}

/** The `BankConnectionErrorCode` an HTTP failure carried, or `null` for any other failure. */
export function bankConnectionErrorOf(failure: unknown): BankConnectionErrorCode | null {
  if (!(failure instanceof HttpErrorResponse)) return null;
  const body: unknown = failure.error;
  if (typeof body !== 'object' || body === null || !('error' in body)) return null;
  return isBankConnectionErrorCode(body.error) ? body.error : null;
}

/** A failure to show: its code (`null` = unknown) and the message to show. */
export interface BankConnectionFailure extends RequestFailure {
  readonly code: BankConnectionErrorCode | null;
  readonly key: TranslationKey;
}

export function bankConnectionFailureOf(failure: unknown): BankConnectionFailure {
  const code: BankConnectionErrorCode | null = bankConnectionErrorOf(failure);
  return {
    code,
    key: code === null ? BANK_CONNECTION_FAILED_KEY : BANK_CONNECTION_ERROR_KEYS[code],
    traceId: traceIdOf(failure),
  };
}

/** The failure for a code the server answered inside a state (a failed setup). */
export function bankConnectionFailureOfCode(
  code: BankConnectionErrorCode,
  traceId: string | null,
): BankConnectionFailure {
  return { code, key: BANK_CONNECTION_ERROR_KEYS[code], traceId };
}

/**
 * The failure a run ended with, as its last message reports it. Two causes need another text than
 * elsewhere: an automatic run that met a TAN, and a refusal, whose reason is among the messages.
 */
export function syncFailureOf(
  code: BankConnectionErrorCode | 'tan-required',
  traceId: string | null,
): BankConnectionFailure {
  if (code === 'tan-required') {
    return { code: null, key: 'bankConnections.error.tanRequired', traceId };
  }
  if (code === 'bank-refused') {
    return { code, key: 'bankConnections.error.syncRefused', traceId };
  }
  return bankConnectionFailureOfCode(code, traceId);
}
