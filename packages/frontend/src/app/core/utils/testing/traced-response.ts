import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';

/** Fixtures for failed responses that carry the backend's trace id. */

export const TRACE_ID_A: string = 'a1'.repeat(16);
export const TRACE_ID_B: string = 'b2'.repeat(16);

export function traceparentOf(traceId: string): Record<string, string> {
  return { traceparent: `00-${traceId}-00f067aa0ba902b7-01` };
}

/** `TestRequest.flush` options of a server error; without `traceId` no header is answered. */
export function serverError(traceId?: string): {
  status: number;
  statusText: string;
  headers?: Record<string, string>;
} {
  return {
    status: 500,
    statusText: 'Server Error',
    ...(traceId === undefined ? {} : { headers: traceparentOf(traceId) }),
  };
}

/** A server error as a failed request hands it to its caller. */
export function failedRequest(traceId: string): HttpErrorResponse {
  return new HttpErrorResponse({
    status: 500,
    statusText: 'Server Error',
    headers: new HttpHeaders(traceparentOf(traceId)),
    error: 'boom',
  });
}
