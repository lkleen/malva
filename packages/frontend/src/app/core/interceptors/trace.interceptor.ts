import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { defer, tap } from 'rxjs';
import { LoggerService, type LogFields } from '../services/logger.service';
import { TRACEPARENT_HEADER, newTraceparent, traceIdOf, type Traceparent } from '../utils/trace-id';

/**
 * Sends a fresh `traceparent` with every request to the app's own API and logs each failed call
 * once: 4xx as `info`, everything else as `error`. A cancelled request is not a failure. The
 * failure propagates unchanged.
 *
 * Registered last, closest to the backend: it sees exactly what the wire answered, logs it before
 * an outer interceptor reacts, and a retry by an outer one gets its own id.
 */
export const traceInterceptor: HttpInterceptorFn = (request: HttpRequest<unknown>, next) => {
  if (!request.url.startsWith('/api/')) return next(request);
  const logger: LoggerService = inject(LoggerService);
  // `defer`: every subscription is a request of its own and gets its own id.
  return defer(() => {
    const sent: Traceparent = newTraceparent();
    return next(request.clone({ setHeaders: { [TRACEPARENT_HEADER]: sent.header } })).pipe(
      tap({
        error: (failure: unknown): void => {
          const status: number | null =
            failure instanceof HttpErrorResponse ? failure.status : null;
          const fields: LogFields = {
            method: request.method,
            path: request.url.split(/[?#]/)[0],
            status,
            // The backend's id; the sent one when nothing came back, which still finds the
            // request in the backend log if it got there.
            traceId: traceIdOf(failure) ?? sent.traceId,
          };
          if (status !== null && status >= 400 && status < 500) {
            logger.info('Request failed', fields);
          } else {
            logger.error('Request failed', fields);
          }
        },
      }),
    );
  });
};
