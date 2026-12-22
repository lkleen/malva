import express from 'express';
import type { Express, Request, Response } from 'express';
import { IncomingMessage, ServerResponse } from 'node:http';
import type { Server } from 'node:http';
import { Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { currentTraceId } from '../logging/trace-context';
import { createTraceMiddleware, requestErrorFields, requestLogLevel } from './trace';

const TRACE_ID: string = '0af7651916cd43dd8448eb211c80319c';
const TRACEPARENT: string = `00-${TRACE_ID}-b7ad6b7169203331-01`;

let server: Server | null = null;

async function start(): Promise<string> {
  const app: Express = express();
  app.use(createTraceMiddleware());
  app.get('/t', (_req: Request, res: Response) => {
    res.json({ traceId: currentTraceId() });
  });
  server = await new Promise<Server>((resolve: (s: Server) => void) => {
    const s: Server = app.listen(0, () => resolve(s));
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/t`;
}

afterEach(() => {
  server?.close();
  server = null;
});

describe('createTraceMiddleware', () => {
  it('reuses a valid incoming traceparent and echoes the trace id', async () => {
    const url: string = await start();
    const res: globalThis.Response = await fetch(url, { headers: { traceparent: TRACEPARENT } });
    expect(((await res.json()) as { traceId: string }).traceId).toBe(TRACE_ID);
    expect(res.headers.get('traceparent')).toMatch(new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-01$`));
  });

  it('creates a new trace id when the header is missing or invalid', async () => {
    const url: string = await start();
    const res: globalThis.Response = await fetch(url, { headers: { traceparent: 'bad' } });
    const traceId: string = ((await res.json()) as { traceId: string }).traceId;
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(res.headers.get('traceparent')).toContain(`00-${traceId}-`);
  });
});

function exchange(url: string, statusCode: number, err?: Error): [IncomingMessage, ServerResponse] {
  const req: IncomingMessage = new IncomingMessage(new Socket());
  req.url = url;
  const res: ServerResponse = new ServerResponse(req);
  res.statusCode = statusCode;
  res.err = err;
  return [req, res];
}

describe('requestLogLevel', () => {
  it('logs a request that failed with an error as error', () => {
    expect(requestLogLevel(...exchange('/api/accounts', 500, new Error('db down')))).toBe('error');
  });

  it('logs a 5xx without an error (a mapped failure) as warn', () => {
    expect(requestLogLevel(...exchange('/api/bank-connections/1/sync', 503))).toBe('warn');
  });

  it('logs API requests, including client errors, as info', () => {
    expect(requestLogLevel(...exchange('/api/accounts', 200))).toBe('info');
    expect(requestLogLevel(...exchange('/api/user/database', 400))).toBe('info');
  });

  it('logs an API request answered inside a mounted router, where Express strips /api', () => {
    const [req, res]: [IncomingMessage, ServerResponse] = exchange('/user/database', 204);
    Object.assign(req, { originalUrl: '/api/user/database' });
    expect(requestLogLevel(req, res)).toBe('info');
  });

  it('does not log successful requests outside /api', () => {
    expect(requestLogLevel(...exchange('/chunk-ABC.js', 200))).toBe('silent');
    expect(requestLogLevel(...exchange('/favicon.svg', 304))).toBe('silent');
    expect(requestLogLevel(...exchange('/missing.js', 404))).toBe('info');
  });
});

describe('requestErrorFields', () => {
  it("drops pino-http's made-up error when no real one was handed over", () => {
    const [, res]: [IncomingMessage, ServerResponse] = exchange('/api/x', 503);
    const fields: ReturnType<typeof requestErrorFields> = requestErrorFields(res, {
      res,
      responseTime: 5,
      err: new Error('failed with status code 503'),
    });
    expect(fields).toEqual({ res, responseTime: 5 });
  });

  it('keeps the real error', () => {
    const err: Error = new Error('db down');
    const [, res]: [IncomingMessage, ServerResponse] = exchange('/api/x', 500, err);
    expect(requestErrorFields(res, { res, responseTime: 5, err }).err).toBe(err);
  });
});
