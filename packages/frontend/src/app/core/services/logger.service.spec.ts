import { TestBed } from '@angular/core/testing';
import { vi, type MockInstance } from 'vitest';
import { LoggerService } from './logger.service';

describe('LoggerService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes time, level, msg and the context to the matching console method', () => {
    const spy: MockInstance<typeof console.warn> = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    const logger: LoggerService = TestBed.inject(LoggerService);

    logger.warn('careful', { traceId: 'abc', status: 502 });

    expect(spy).toHaveBeenCalledTimes(1);
    const line: Record<string, unknown> = spy.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(line).toMatchObject({ level: 'warn', msg: 'careful', traceId: 'abc', status: 502 });
    expect(new Date(line['time'] as string).toISOString()).toBe(line['time']);
  });

  it.each(['debug', 'info', 'error'] as const)('routes %s to console.%s', (level) => {
    const spy: MockInstance<(typeof console)[typeof level]> = vi
      .spyOn(console, level)
      .mockImplementation(() => undefined);

    TestBed.inject(LoggerService)[level]('hello');

    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ level, msg: 'hello' }));
  });
});
