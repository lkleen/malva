import { describe, expect, it } from 'vitest';
import { currentTraceId, newTraceId, parseTraceparent, runWithTrace } from './trace-context';

const TRACE_ID: string = '0af7651916cd43dd8448eb211c80319c';
const PARENT_ID: string = 'b7ad6b7169203331';

describe('newTraceId', () => {
  it('is 32 lowercase hex characters and differs per call', () => {
    expect(newTraceId()).toMatch(/^[0-9a-f]{32}$/);
    expect(newTraceId()).not.toBe(newTraceId());
  });
});

describe('parseTraceparent', () => {
  it('returns the trace id of a valid header', () => {
    expect(parseTraceparent(`00-${TRACE_ID}-${PARENT_ID}-01`)).toBe(TRACE_ID);
  });

  it('returns null for an absent header', () => {
    expect(parseTraceparent(undefined)).toBeNull();
  });

  it.each([
    ['garbage', 'nonsense'],
    ['uppercase hex', `00-${TRACE_ID.toUpperCase()}-${PARENT_ID}-01`],
    ['short trace id', `00-abc-${PARENT_ID}-01`],
    ['unknown version', `01-${TRACE_ID}-${PARENT_ID}-01`],
    ['all-zero trace id', `00-${'0'.repeat(32)}-${PARENT_ID}-01`],
    ['all-zero parent id', `00-${TRACE_ID}-${'0'.repeat(16)}-01`],
  ])('returns null for %s', (_name: string, header: string) => {
    expect(parseTraceparent(header)).toBeNull();
  });
});

describe('runWithTrace', () => {
  it('has no current trace id outside a run', () => {
    expect(currentTraceId()).toBeUndefined();
  });

  it('keeps the trace id across an await', async () => {
    const seen: string | undefined = await runWithTrace('abc', async () => {
      await new Promise<void>((resolve: () => void) => setTimeout(resolve, 5));
      return currentTraceId();
    });
    expect(seen).toBe('abc');
    expect(currentTraceId()).toBeUndefined();
  });
});
