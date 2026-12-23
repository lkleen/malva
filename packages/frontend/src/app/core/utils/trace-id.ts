import { HttpErrorResponse } from '@angular/common/http';

/** The W3C Trace Context header, on requests and on the backend's responses. */
export const TRACEPARENT_HEADER = 'traceparent';

const TRACEPARENT_PATTERN: RegExp = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/;
const ALL_ZERO: RegExp = /^0+$/;

export interface Traceparent {
  readonly traceId: string;
  /** The header value. */
  readonly header: string;
}

/**
 * What the UI keeps about a failed request. Held in one piece of state together with whatever else
 * describes the error, so an older id can never stay next to a newer error.
 */
export interface RequestFailure {
  /** `null` when there is no id to show: no response header, or not an HTTP failure. */
  readonly traceId: string | null;
}

/** `bytes` random bytes as hex, never all zero (invalid in a `traceparent`). */
function randomHex(bytes: number): string {
  let hex: string;
  do {
    // `getRandomValues`, not `randomUUID`: the latter is missing on plain-http origins.
    hex = Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte: number): string =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
  } while (ALL_ZERO.test(hex));
  return hex;
}

export function newTraceparent(): Traceparent {
  const traceId: string = randomHex(16);
  return { traceId, header: `00-${traceId}-${randomHex(8)}-01` };
}

/**
 * The trace id the backend answered a failed request with (its `traceparent` response header), or
 * `null` when the failure carries none.
 */
export function traceIdOf(failure: unknown): string | null {
  if (!(failure instanceof HttpErrorResponse)) return null;
  const header: string | null = failure.headers.get(TRACEPARENT_HEADER);
  const match: RegExpExecArray | null = header === null ? null : TRACEPARENT_PATTERN.exec(header);
  if (match === null || ALL_ZERO.test(match[1]) || ALL_ZERO.test(match[2])) return null;
  return match[1];
}

export function requestFailureOf(failure: unknown): RequestFailure {
  return { traceId: traceIdOf(failure) };
}
