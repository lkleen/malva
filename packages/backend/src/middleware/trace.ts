import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import pinoHttp from 'pino-http';
import type { HttpLogger } from 'pino-http';
import { logger } from '../logging/logger';
import { newTraceId, parseTraceparent, runWithTrace } from '../logging/trace-context';

type RequestLogLevel = 'error' | 'warn' | 'info' | 'silent';

/** The completion line's fields; `err` only when the request failed with a real error. */
interface CompletionFields {
  readonly res: ServerResponse;
  readonly responseTime: number;
  readonly err?: Error;
}

/**
 * Level of a request's completion line. A request that failed with an error (handed over as
 * `res.err` by the error handler) is the one `error` line of that failure; a 5xx without one is an
 * expected, mapped failure (e.g. the bank is unavailable); successful requests for anything but
 * `/api` (static files, the app shell) are not logged.
 */
export function requestLogLevel(req: IncomingMessage, res: ServerResponse): RequestLogLevel {
  if (res.err !== undefined) return 'error';
  if (res.statusCode >= 500) return 'warn';
  // Inside a mounted router Express strips the mount path from `req.url`; `originalUrl` keeps it.
  const url: string =
    (req as IncomingMessage & { originalUrl?: string }).originalUrl ?? req.url ?? '';
  if (res.statusCode < 400 && !url.startsWith('/api')) return 'silent';
  return 'info';
}

/**
 * pino-http attaches a made-up `Error('failed with status code …')` to every 5xx without
 * `res.err`; its stack only points into pino-http, so it is dropped.
 */
export function requestErrorFields(
  res: ServerResponse,
  fields: CompletionFields,
): CompletionFields {
  return res.err === undefined ? { res: fields.res, responseTime: fields.responseTime } : fields;
}

/**
 * Assigns every request a trace id (the incoming W3C `traceparent` when valid, else a new one),
 * logs the request with it, echoes it in the `traceparent` response header and runs the rest of
 * the request inside its trace context. Only method, url, status and duration are logged, plus the
 * error of a failed request (see `requestLogLevel`).
 */
export function createTraceMiddleware(): RequestHandler {
  const httpLogger: HttpLogger = pinoHttp({
    logger,
    genReqId: (req: IncomingMessage): string => {
      const header: string | undefined = req.headers['traceparent'] as string | undefined;
      const parsed: string | null = parseTraceparent(header);
      if (parsed !== null) return parsed;
      if (header !== undefined) logger.warn('Ignored an invalid traceparent header');
      return newTraceId();
    },
    customLogLevel: requestLogLevel,
    // The 4-parameter signature is pino-http's; the 4th (the fields) is the one needed.
    // eslint-disable-next-line @typescript-eslint/max-params
    customErrorObject: (
      _req: IncomingMessage,
      res: ServerResponse,
      _error: Error,
      fields: CompletionFields,
    ): CompletionFields => requestErrorFields(res, fields),
    customErrorMessage: (_req: IncomingMessage, res: ServerResponse): string =>
      res.err === undefined ? 'request completed' : 'request failed',
    customProps: (req: IncomingMessage): { traceId: string } => ({ traceId: String(req.id) }),
    serializers: {
      req: (req: { method: string; url: string }): { method: string; url: string } => ({
        method: req.method,
        url: req.url,
      }),
      res: (res: { statusCode: number }): { statusCode: number } => ({
        statusCode: res.statusCode,
      }),
    },
  });
  return (req: Request, res: Response, next: NextFunction): void => {
    httpLogger(req, res);
    const traceId: string = String(req.id);
    res.setHeader('traceparent', `00-${traceId}-${randomBytes(8).toString('hex')}-01`);
    runWithTrace(traceId, next);
  };
}
