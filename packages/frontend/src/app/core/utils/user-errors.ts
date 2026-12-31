import { HttpErrorResponse } from '@angular/common/http';
import type { DatabaseConnectionTestResponse, UserError } from '@malva/shared/contracts/user';

/** Every code; a `Record` so that the compiler names one that is missing. */
const USER_ERRORS: Record<UserError['error'], true> = {
  'access-required': true,
  'role-not-sufficient': true,
  'unknown-user': true,
  'last-owner': true,
  'database-not-configured': true,
  'host-not-allowed': true,
  busy: true,
  'schema-too-new': true,
  'demo-mode': true,
  'local-mode': true,
};

function isUserError(code: unknown): code is UserError['error'] {
  return typeof code === 'string' && Object.hasOwn(USER_ERRORS, code);
}

/**
 * The `UserError.error` an HTTP failure carried, or `null` for any other failure (network, 5xx,
 * a body without a known error code).
 */
export function userErrorOf(failure: unknown): UserError['error'] | null {
  if (!(failure instanceof HttpErrorResponse)) return null;
  const body: unknown = failure.error;
  if (typeof body !== 'object' || body === null || !('error' in body)) return null;
  const code: unknown = body.error;
  return isUserError(code) ? code : null;
}

/**
 * The connection test result a failed `PUT /api/database` carried (`400` with a
 * `DatabaseConnectionTestResponse`), or `null` for any other failure.
 */
export function testResultOf(failure: unknown): DatabaseConnectionTestResponse | null {
  if (!(failure instanceof HttpErrorResponse) || failure.status !== 400) return null;
  const body: unknown = failure.error;
  if (
    typeof body !== 'object' ||
    body === null ||
    !('ok' in body) ||
    !('schema' in body) ||
    !('error' in body)
  ) {
    return null;
  }
  if (typeof body.ok !== 'boolean') return null;
  const schema: unknown = body.schema;
  if (schema !== null && schema !== 'empty' && schema !== 'malva' && schema !== 'other') {
    return null;
  }
  if (body.error !== null && typeof body.error !== 'string') return null;
  return {
    ok: body.ok,
    schema: schema as 'empty' | 'malva' | 'other' | null,
    error: body.error,
  };
}
