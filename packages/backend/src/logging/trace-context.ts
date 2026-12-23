import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';

/** What one unit of work (a request, a job run) carries through its async context. */
interface TraceStore {
  readonly traceId: string;
}

const traceStorage: AsyncLocalStorage<TraceStore | undefined> = new AsyncLocalStorage<
  TraceStore | undefined
>();

/** W3C `traceparent`, version 00: `00-<32 hex trace id>-<16 hex span id>-<2 hex flags>`. */
const TRACEPARENT: RegExp = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/;
/** An id of only zeros is invalid per W3C. */
const ALL_ZERO: RegExp = /^0+$/;

export function newTraceId(): string {
  return randomBytes(16).toString('hex');
}

/** The trace id of a `traceparent` header; `null` when the header is not a valid one. */
export function parseTraceparent(header: string): string | null {
  const match: RegExpExecArray | null = TRACEPARENT.exec(header);
  const traceId: string | undefined = match?.[1];
  const spanId: string | undefined = match?.[2];
  if (traceId === undefined || spanId === undefined) return null;
  return ALL_ZERO.test(traceId) || ALL_ZERO.test(spanId) ? null : traceId;
}

/** A `traceparent` for the trace, with a fresh span id. */
export function formatTraceparent(traceId: string): string {
  return `00-${traceId}-${randomBytes(8).toString('hex')}-01`;
}

/** Runs `fn`, and everything it awaits, as part of the trace: its log lines carry the id. */
export function runWithTrace<T>(traceId: string, fn: () => T): T {
  return traceStorage.run({ traceId }, fn);
}

/**
 * Runs `fn` outside any trace. For events of long-lived resources (an idle pool connection): their
 * emitters keep the async context of the request that happened to create them.
 */
export function runOutsideTrace<T>(fn: () => T): T {
  return traceStorage.run(undefined, fn);
}

/** The trace id of the current unit of work; `undefined` outside one (startup, shutdown). */
export function currentTraceId(): string | undefined {
  return traceStorage.getStore()?.traceId;
}
