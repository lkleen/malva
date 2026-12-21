import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';

interface TraceStore {
  readonly traceId: string;
}

const storage: AsyncLocalStorage<TraceStore> = new AsyncLocalStorage<TraceStore>();

// W3C Trace Context: version 00, 32 hex trace id, 16 hex parent id, 2 hex flags (lowercase).
const TRACEPARENT: RegExp = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/;
const ALL_ZEROS_TRACE_ID: string = '0'.repeat(32);
const ALL_ZEROS_PARENT_ID: string = '0'.repeat(16);

/** A new random trace id: 32 lowercase hex characters. */
export function newTraceId(): string {
  return randomBytes(16).toString('hex');
}

/** The trace id of a valid W3C `traceparent` header, or `null` when absent or invalid. */
export function parseTraceparent(header: string | undefined): string | null {
  if (header === undefined) return null;
  const match: RegExpExecArray | null = TRACEPARENT.exec(header);
  if (match === null) return null;
  const traceId: string = match[1] as string;
  const parentId: string = match[2] as string;
  if (traceId === ALL_ZEROS_TRACE_ID || parentId === ALL_ZEROS_PARENT_ID) return null;
  return traceId;
}

/** Runs `fn` with `traceId` as the current trace, across every await inside it. */
export function runWithTrace<T>(traceId: string, fn: () => T): T {
  return storage.run({ traceId }, fn);
}

/** The trace id of the surrounding `runWithTrace`, or `undefined` outside one. */
export function currentTraceId(): string | undefined {
  return storage.getStore()?.traceId;
}
