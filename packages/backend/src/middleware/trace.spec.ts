import express from 'express';
import type { Express, Request, Response } from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { currentTraceId } from '../logging/trace-context';
import { createTraceMiddleware } from './trace';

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
