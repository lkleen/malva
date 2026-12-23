import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { TRACE_ID_A, traceparentOf } from './testing/traced-response';
import { newTraceparent, requestFailureOf, traceIdOf } from './trace-id';

function failure(header?: string): HttpErrorResponse {
  return new HttpErrorResponse({
    status: 500,
    headers: new HttpHeaders(header === undefined ? {} : { traceparent: header }),
  });
}

describe('traceIdOf', () => {
  it('reads the trace id of the response header', () => {
    const header: string = traceparentOf(TRACE_ID_A)['traceparent'];
    expect(traceIdOf(failure(header))).toBe(TRACE_ID_A);
    expect(requestFailureOf(failure(header))).toEqual({ traceId: TRACE_ID_A });
  });

  it.each([
    undefined,
    '',
    'nonsense',
    `00-${'0'.repeat(32)}-00f067aa0ba902b7-01`,
    `00-${TRACE_ID_A}-${'0'.repeat(16)}-01`,
    `00-${TRACE_ID_A.slice(1)}-00f067aa0ba902b7-01`,
  ])('is null for the header %s', (header: string | undefined) => {
    expect(traceIdOf(failure(header))).toBeNull();
  });

  it('is null for anything but an HTTP failure', () => {
    expect(traceIdOf(new Error('boom'))).toBeNull();
    expect(traceIdOf(undefined)).toBeNull();
  });
});

describe('newTraceparent', () => {
  it('is a sampled version 00 header carrying its trace id', () => {
    const { traceId, header } = newTraceparent();
    expect(header).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(header.split('-')[1]).toBe(traceId);
  });

  it('never yields an all-zero id', () => {
    let calls: number = 0;
    vi.spyOn(crypto, 'getRandomValues').mockImplementation(
      <T extends ArrayBufferView | null>(array: T): T => {
        calls += 1;
        // The first draw of each id is all zero and must be thrown away.
        if (calls % 2 === 0 && array instanceof Uint8Array) array.fill(1);
        return array;
      },
    );
    expect(newTraceparent().header).toBe(`00-${'01'.repeat(16)}-${'01'.repeat(8)}-01`);
  });
});
