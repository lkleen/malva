import { ErrorHandler, Injectable, inject } from '@angular/core';
import { LoggerService } from '../services/logger.service';

/**
 * Replaces Angular's handler, which prints the whole error object to the console: for an HTTP
 * failure that is the response body and the URL with its query, a second time after the trace
 * interceptor's entry.
 */
@Injectable()
export class LoggingErrorHandler implements ErrorHandler {
  private readonly logger: LoggerService = inject(LoggerService);

  handleError(error: unknown): void {
    this.logger.unexpected('Unhandled error', error);
  }
}
