export interface Traceparent {
  readonly header: string;
  readonly traceId: string;
}

function randomHex(byteCount: number): string {
  const bytes: Uint8Array = crypto.getRandomValues(new Uint8Array(byteCount));
  return Array.from(bytes, (byte: number): string => byte.toString(16).padStart(2, '0')).join('');
}

/** A new W3C `traceparent` (version 00, sampled) with random trace and span ids. */
export function newTraceparent(): Traceparent {
  const traceId: string = randomHex(16);
  const spanId: string = randomHex(8);
  return { header: `00-${traceId}-${spanId}-01`, traceId };
}
