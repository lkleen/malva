import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import type { MockInstance } from 'vitest';
import { LoggingErrorHandler } from './logging-error-handler';

describe('LoggingErrorHandler', () => {
  let handler: LoggingErrorHandler;
  let error: MockInstance;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [LoggingErrorHandler] });
    handler = TestBed.inject(LoggingErrorHandler);
    error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('logs an unhandled error as one structured entry', () => {
    handler.handleError(new RangeError('out of range'));
    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        level: 'error',
        traceId: null,
        msg: 'Unhandled error',
        err: expect.objectContaining({ name: 'RangeError', message: 'out of range' }),
      }),
    );
  });

  it('leaves an HTTP failure to the trace interceptor', () => {
    handler.handleError(new HttpErrorResponse({ status: 500, error: { secret: 1 } }));
    expect(error).not.toHaveBeenCalled();
  });
});
