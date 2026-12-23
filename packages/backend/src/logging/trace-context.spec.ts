import { describe, expect, it } from 'vitest';
import {
  currentTraceId,
  formatTraceparent,
  newTraceId,
  parseTraceparent,
  runOutsideTrace,
  runWithTrace,
} from './trace-context';

const TRACE_ID: string = 'a1'.repeat(16);
const SPAN_ID: string = 'b2'.repeat(8);

describe('parseTraceparent', () => {
  it('returns the trace id of a valid header', () => {
    expect(parseTraceparent(`00-${TRACE_ID}-${SPAN_ID}-01`)).toBe(TRACE_ID);
  });

  it.each([
    ['empty', ''],
    ['only an id', TRACE_ID],
    ['another version', `01-${TRACE_ID}-${SPAN_ID}-01`],
    ['upper case', `00-${TRACE_ID.toUpperCase()}-${SPAN_ID}-01`],
    ['a short id', `00-${TRACE_ID.slice(1)}-${SPAN_ID}-01`],
    ['an all-zero trace id', `00-${'0'.repeat(32)}-${SPAN_ID}-01`],
    ['an all-zero span id', `00-${TRACE_ID}-${'0'.repeat(16)}-01`],
    ['two joined headers', `00-${TRACE_ID}-${SPAN_ID}-01, 00-${TRACE_ID}-${SPAN_ID}-01`],
    ['a trailing line break', `00-${TRACE_ID}-${SPAN_ID}-01\n`],
  ])('refuses %s', (_label: string, header: string) => {
    expect(parseTraceparent(header)).toBeNull();
  });
});

describe('formatTraceparent', () => {
  it('writes a header that parses back to the id', () => {
    const traceId: string = newTraceId();

    expect(parseTraceparent(formatTraceparent(traceId))).toBe(traceId);
  });
});

describe('the trace context', () => {
  it('follows awaited work and is gone outside of it', async () => {
    const seen: string | undefined = await runWithTrace(TRACE_ID, async () => {
      await new Promise<void>((resolve: () => void) => setTimeout(resolve, 1));
      return currentTraceId();
    });

    expect(seen).toBe(TRACE_ID);
    expect(currentTraceId()).toBeUndefined();
  });

  it('can be left for events that belong to no request', () => {
    expect(runWithTrace(TRACE_ID, () => runOutsideTrace(currentTraceId))).toBeUndefined();
  });
});
