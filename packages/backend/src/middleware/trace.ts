import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import pinoHttp from 'pino-http';
import type { HttpLogger } from 'pino-http';
import { logger } from '../logging/logger';
import { newTraceId, parseTraceparent, runWithTrace } from '../logging/trace-context';

/**
 * Assigns every request a trace id (the incoming W3C `traceparent` when valid, else a new one),
 * logs the request with it, echoes it in the `traceparent` response header and runs the rest of
 * the request inside its trace context. Only method, url, status and duration are logged.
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
    customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error): 'error' | 'info' =>
      err !== undefined || res.statusCode >= 500 ? 'error' : 'info',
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
