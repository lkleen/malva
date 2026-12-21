import { newTraceparent, Traceparent } from './trace-id';

describe('newTraceparent', () => {
  it('builds a W3C traceparent whose trace id is embedded in the header', () => {
    const result: Traceparent = newTraceparent();

    expect(result.header).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(result.header.split('-')[1]).toBe(result.traceId);
  });

  it('returns a different trace id each time', () => {
    expect(newTraceparent().traceId).not.toBe(newTraceparent().traceId);
  });
});
