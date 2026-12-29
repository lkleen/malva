import express from 'express';
import type { Express } from 'express';
import type { About } from '@malva/shared/contracts/about';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AboutProvider } from '../about/build-info';
import { createErrorHandler } from '../logging/http-logging';
import { createLogger, installLogger } from '../logging/logger';
import { createAboutRouter } from './about';

interface HttpResponse {
  status: number;
  body: unknown;
}

const RELEASE: About = {
  version: '1.4.0',
  build: { state: 'release', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' },
};

function listen(
  about: AboutProvider,
): Promise<{ server: ReturnType<Express['listen']>; url: string }> {
  return new Promise((resolve): void => {
    const app: Express = express();
    app.use('/about', createAboutRouter(about));
    // The app's own error handler: a rejected provider must reach it through `next`.
    app.use(createErrorHandler());
    const server: ReturnType<Express['listen']> = app.listen(0, (): void => {
      const address = server.address();
      if (address === null || typeof address === 'string') throw new Error('No port');
      resolve({ server, url: `http://localhost:${address.port}` });
    });
  });
}

let ok: Awaited<ReturnType<typeof listen>>;
let failing: Awaited<ReturnType<typeof listen>>;

beforeAll(async (): Promise<void> => {
  // Silent: the error handler logs the failure through the installed logger.
  installLogger(createLogger('silent'));
  ok = await listen(async (): Promise<About> => RELEASE);
  failing = await listen(async (): Promise<About> => {
    throw new Error('provider broke');
  });
});

afterAll(async (): Promise<void> => {
  await new Promise<void>((resolve: () => void): void => {
    ok.server.close(() => resolve());
  });
  await new Promise<void>((resolve: () => void): void => {
    failing.server.close(() => resolve());
  });
});

async function get(base: string): Promise<HttpResponse> {
  const response: globalThis.Response = await fetch(`${base}/about`);
  return { status: response.status, body: await response.json() };
}

describe('GET /about', () => {
  it('answers what the provider says', async () => {
    const response: HttpResponse = await get(ok.url);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(RELEASE);
  });

  it('passes a rejected provider on to the error handler', async () => {
    const response: HttpResponse = await get(failing.url);
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'Internal Server Error' });
  });
});
