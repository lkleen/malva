import { ErrorHandler, Injectable, inject } from '@angular/core';
import { FailureNoticeService } from '../services/failure-notice.service';

/** The browser reports this harmless delay of a layout callback as an error; nothing failed. */
const RESIZE_OBSERVER_DELAY: RegExp = /^ResizeObserver loop/;

/** zone.js wraps the reason of an unhandled promise rejection; its text can hold response bodies. */
function reasonOf(error: unknown): unknown {
  return error instanceof Error && 'rejection' in error ? error.rejection : error;
}

function isResizeObserverDelay(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    RESIZE_OBSERVER_DELAY.test(error.message) ||
    (error.cause instanceof ErrorEvent && RESIZE_OBSERVER_DELAY.test(error.cause.message))
  );
}

/**
 * Replaces Angular's handler, which prints the whole error object to the console: for an HTTP
 * failure that is the response body and the URL with its query, a second time after the trace
 * interceptor's entry. Also tells the user: an error that gets here was shown nowhere else.
 */
@Injectable()
export class LoggingErrorHandler implements ErrorHandler {
  private readonly failures: FailureNoticeService = inject(FailureNoticeService);

  handleError(error: unknown): void {
    if (isResizeObserverDelay(error)) return;
    this.failures.unhandled(reasonOf(error));
  }
}
