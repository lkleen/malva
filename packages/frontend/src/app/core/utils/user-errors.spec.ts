import { HttpErrorResponse } from '@angular/common/http';
import { testResultOf, userErrorOf } from './user-errors';

function failure(status: number, error: unknown): HttpErrorResponse {
  return new HttpErrorResponse({ status, error });
}

describe('userErrorOf', () => {
  it('reads a known error code', () => {
    expect(userErrorOf(failure(409, { error: 'database-not-configured' }))).toBe(
      'database-not-configured',
    );
    expect(userErrorOf(failure(409, { error: 'busy' }))).toBe('busy');
  });

  it.each(['access-required', 'role-not-sufficient', 'unknown-user', 'last-owner'])(
    'reads %s',
    (code: string) => {
      expect(userErrorOf(failure(403, { error: code }))).toBe(code);
    },
  );

  it('ignores unknown codes and other failures', () => {
    expect(userErrorOf(failure(400, { error: 'locked' }))).toBeNull();
    expect(userErrorOf(failure(500, 'boom'))).toBeNull();
    expect(userErrorOf(new Error('x'))).toBeNull();
  });
});

describe('testResultOf', () => {
  it('reads the test result of a 400', () => {
    expect(testResultOf(failure(400, { ok: false, schema: 'other', error: 'refused' }))).toEqual({
      ok: false,
      schema: 'other',
      error: 'refused',
    });
    expect(testResultOf(failure(400, { ok: true, schema: 'empty', error: null }))).toEqual({
      ok: true,
      schema: 'empty',
      error: null,
    });
    expect(testResultOf(failure(400, { ok: true, schema: 'malva', error: null }))).toEqual({
      ok: true,
      schema: 'malva',
      error: null,
    });
  });

  it('is null for error codes and other statuses', () => {
    expect(testResultOf(failure(400, { error: 'host-not-allowed' }))).toBeNull();
    expect(testResultOf(failure(500, { ok: false, schema: 'empty', error: null }))).toBeNull();
  });
});
