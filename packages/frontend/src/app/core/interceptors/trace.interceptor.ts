import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { newTraceparent, Traceparent } from '../logging/trace-id';
import { LoggerService } from '../services/logger.service';

/**
 * Sends a fresh W3C `traceparent` with every `/api` request and logs a failed request with the
 * same trace id, so a console line can be matched with the backend's log. The failure still
 * propagates to the caller.
 */
export const traceInterceptor: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith('/api')) return next(request);
  const logger: LoggerService = inject(LoggerService);
  const trace: Traceparent = newTraceparent();
  return next(request.clone({ setHeaders: { traceparent: trace.header } })).pipe(
    catchError((failure: unknown) => {
      const status: number | undefined =
        failure instanceof HttpErrorResponse ? failure.status : undefined;
      // A 4xx answer is an expected failure (e.g. a known user error); everything else is not.
      const expected: boolean = status !== undefined && status >= 400 && status < 500;
      logger[expected ? 'info' : 'error']('HTTP request failed', {
        traceId: trace.traceId,
        method: request.method,
        url: request.url,
        status,
      });
      return throwError(() => failure);
    }),
  );
};
