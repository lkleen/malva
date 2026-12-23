import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import type { MockInstance } from 'vitest';
import { FailureNoticeService } from '../services/failure-notice.service';
import { TRACE_ID_A, failedRequest } from '../utils/testing/traced-response';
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

  it('tells the user about an unhandled error', () => {
    handler.handleError(new RangeError('out of range'));
    expect(TestBed.inject(FailureNoticeService).notice()).toEqual({
      key: 'failure.unexpected',
      traceId: null,
    });
  });

  it('unwraps a rejected promise: shows the trace id, logs no response body', () => {
    const failure: HttpErrorResponse = failedRequest(TRACE_ID_A);
    handler.handleError(
      Object.assign(new Error('Uncaught (in promise): canary'), { rejection: failure }),
    );
    expect(TestBed.inject(FailureNoticeService).notice()).toEqual({
      key: 'failure.request',
      traceId: TRACE_ID_A,
    });
    expect(error).not.toHaveBeenCalled();
  });

  it('ignores the delay the browser reports for a layout callback', () => {
    const message: string = 'ResizeObserver loop completed with undelivered notifications.';
    handler.handleError(
      new Error('An ErrorEvent with no error occurred.', {
        cause: new ErrorEvent('error', { message }),
      }),
    );
    expect(error).not.toHaveBeenCalled();
    expect(TestBed.inject(FailureNoticeService).notice()).toBeNull();
  });
});
