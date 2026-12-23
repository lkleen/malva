import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import type { LevelWithSilent, Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { HttpLogger } from 'pino-http';
import {
  currentTraceId,
  formatTraceparent,
  newTraceId,
  parseTraceparent,
  runWithTrace,
} from './trace-context';

/** The W3C trace header, on requests and responses. */
export const TRACEPARENT_HEADER: string = 'traceparent';

/** How a response ended: fully sent, or the connection closed before that. */
type ResponseEnd = 'finished' | 'closed';

/** Set when a response ends, right before its completion line is written. */
const responseEnds: WeakMap<Response, ResponseEnd> = new WeakMap<Response, ResponseEnd>();

/** The path as the client sent it, without the query string, which can hold anything. */
function requestPath(req: Request): string {
  return req.originalUrl.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '').replace(/[?#].*$/s, '');
}

/** Express matches routes case-insensitively, so this does too. */
function isApiRequest(req: Request): boolean {
  return /^\/api(\/|$)/i.test(requestPath(req));
}

/**
 * Gives every request a trace id: the one of a valid `traceparent` header, else a fresh one. It is
 * returned in the `traceparent` response header, and every log line of the request carries it.
 * Must be the first middleware, so refused and failed requests have an id too.
 */
export function createTraceMiddleware(logger: Logger): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const header: string | string[] | undefined = req.headers[TRACEPARENT_HEADER];
    const received: string | null = typeof header === 'string' ? parseTraceparent(header) : null;
    const traceId: string = received ?? newTraceId();
    res.setHeader(TRACEPARENT_HEADER, formatTraceparent(traceId));
    runWithTrace(traceId, (): void => {
      // Browsers load the app shell and its files without the header; only API calls must have it.
      if (received === null && isApiRequest(req)) {
        const reason: string = header === undefined ? 'missing' : 'invalid';
        logger.warn({ reason }, 'No usable traceparent header, created a trace id');
      }
      next();
    });
  };
}

/** body-parser's error for a client that left while sending its body. */
function isClientAbort(error: Error): boolean {
  return 'type' in error && error.type === 'request.aborted';
}

/**
 * The 4xx status of a request Express itself could not read, or `null` for any other error: the body
 * is not valid JSON, too large or in an unknown encoding (body-parser), or the path holds a broken
 * `%` escape. Only these: a status on another library's error says nothing about our client.
 */
function unreadableRequestStatus(error: Error): number | null {
  const fromBodyParser: boolean =
    'type' in error && typeof error.type === 'string' && 'expose' in error && error.expose === true;
  if (!fromBodyParser && !(error instanceof URIError)) return null;
  const status: unknown = 'status' in error ? error.status : undefined;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : null;
}

function unreadableRequestMessage(status: number): string {
  if (status === 413) return 'Request too large';
  return status === 415 ? 'Unsupported content type' : 'Invalid request';
}

/** The request failed on our side, as opposed to one that was refused. */
function hasFailed(res: Response): boolean {
  if (res.statusCode >= 500) return true;
  return res.err !== undefined && unreadableRequestStatus(res.err) === null;
}

/** The client left before it had the whole response, and nothing failed on our side. */
function isAborted(res: Response): boolean {
  if (res.err !== undefined) return isClientAbort(res.err);
  return responseEnds.get(res) === 'closed';
}

function completionLevel(req: Request, res: Response): LevelWithSilent {
  if (isAborted(res)) return isApiRequest(req) ? 'info' : 'silent';
  if (hasFailed(res)) return 'error';
  // Successful static files and the app shell are not logged.
  return res.statusCode < 400 && !isApiRequest(req) ? 'silent' : 'info';
}

function completionMessage(res: Response): string {
  if (isAborted(res)) return 'request aborted';
  return hasFailed(res) ? 'request failed' : 'request completed';
}

/** The completion line's fields: never the body, headers or query string. */
function completionFields(res: Response, responseTime: number): object {
  // The status of an aborted request never reached the client, so it is not reported.
  if (isAborted(res)) return { responseTime };
  const fields: object = { res: { statusCode: res.statusCode }, responseTime };
  return res.err === undefined ? fields : { ...fields, err: res.err };
}

/** What pino-http passes to the object hooks; only its duration is used. */
interface CompletionValues {
  readonly responseTime: number;
}

function requestTraceId(): string {
  const traceId: string | undefined = currentTraceId();
  if (traceId === undefined) throw new Error('The request logger must run after the trace id');
  return traceId;
}

/**
 * Writes one line per API request when it ends, and one per failed request for anything else. An
 * error the error handler left in `res.err` is part of that line. Goes right after the trace
 * middleware.
 */
export function createRequestLogger(logger: Logger): RequestHandler {
  const logRequest: HttpLogger<Request, Response> = pinoHttp<Request, Response>({
    logger,
    // Our serializers get the original objects, not pino-http's copies of all headers.
    wrapSerializers: false,
    serializers: {
      req: (req: Request): object => ({ method: req.method, url: requestPath(req) }),
    },
    genReqId: requestTraceId,
    // Bound to the request: an aborted connection ends outside the request's async context.
    customProps: (req: Request): object => ({ traceId: req.id }),
    customLogLevel: completionLevel,
    customSuccessMessage: (_req: Request, res: Response): string => completionMessage(res),
    customErrorMessage: (_req: Request, res: Response): string => completionMessage(res),
    customSuccessObject: (_req: Request, res: Response, values: CompletionValues): object =>
      completionFields(res, values.responseTime),
    // pino-http makes up an error for a 5xx without one; `completionFields` leaves it out.
    // eslint-disable-next-line @typescript-eslint/max-params -- the signature is pino-http's
    customErrorObject: (_req: Request, res: Response, _error: Error, values: CompletionValues) =>
      completionFields(res, values.responseTime),
  });
  return (req: Request, res: Response, next: NextFunction): void => {
    const endsAs = (end: ResponseEnd) => (): void => {
      if (!responseEnds.has(res)) responseEnds.set(res, end);
    };
    // Before pino-http's own listeners, which write the completion line.
    res.once('finish', endsAs('finished'));
    res.once('close', endsAs('closed'));
    logRequest(req, res, next);
  };
}

/**
 * The top-level error handler: every route hands unexpected errors to `next(err)`, and they all
 * land here. The error goes into `res.err`, so the request's completion line carries it. A request
 * that could not be read gets its 4xx, everything else a 500.
 */
export function createErrorHandler(): ErrorRequestHandler {
  // Express recognises an error handler by its four parameters.
  // eslint-disable-next-line @typescript-eslint/max-params
  return (err: unknown, req: Request, res: Response, next: NextFunction): void => {
    const error: Error =
      err instanceof Error ? err : new Error(`A ${typeof err} was thrown instead of an Error`);
    res.err = error;
    // The completion line is already written, e.g. because the client left while the work was
    // still running. Without this line the error would be lost.
    if (responseEnds.has(res) && !isClientAbort(error)) {
      req.log.error({ err: error }, 'request failed after its response ended');
    }
    if (res.headersSent) {
      next(error);
      return;
    }
    const unreadable: number | null = unreadableRequestStatus(error);
    if (unreadable !== null) {
      res.status(unreadable).json({ error: unreadableRequestMessage(unreadable) });
      return;
    }
    res.status(500).json({ error: 'Internal Server Error' });
  };
}
