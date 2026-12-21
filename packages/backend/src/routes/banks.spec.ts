import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataSource } from '../config/config';
import { BankDirectory } from '../banks/bank-directory';
import { createBanksRouter } from './banks';

interface HttpResponse {
  status: number;
  body: unknown;
}

const directory: BankDirectory = new BankDirectory(
  [{ bank_code: '20041144', name: 'comdirect bank', city: 'Quickborn', bic: 'COBADEHDXXX' }],
  [{ bank_code: '20041144', server_url: 'https://fints.comdirect.de/fints' }],
);

function listen(
  dataSource: DataSource,
): Promise<{ server: ReturnType<Express['listen']>; url: string }> {
  return new Promise((resolve): void => {
    const app: Express = express();
    app.use('/banks', createBanksRouter({ dataSource, directory }));
    const server: ReturnType<Express['listen']> = app.listen(0, (): void => {
      const address: AddressInfo | string | null = server.address();
      if (address === null || typeof address === 'string') throw new Error('No port');
      resolve({ server, url: `http://localhost:${address.port}` });
    });
  });
}

let local: Awaited<ReturnType<typeof listen>>;
let demo: Awaited<ReturnType<typeof listen>>;

beforeAll(async (): Promise<void> => {
  local = await listen('local');
  demo = await listen('demo');
});

afterAll(async (): Promise<void> => {
  await new Promise<void>((resolve: () => void): void => {
    local.server.close(() => resolve());
  });
  await new Promise<void>((resolve: () => void): void => {
    demo.server.close(() => resolve());
  });
});

async function get(base: string, query: string): Promise<HttpResponse> {
  const response: globalThis.Response = await fetch(`${base}/banks${query}`);
  return { status: response.status, body: await response.json() };
}

describe('GET /banks', () => {
  it('answers the matching banks', async () => {
    const response: HttpResponse = await get(local.url, '?q=comdirect');
    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      {
        bank_code: '20041144',
        name: 'comdirect bank',
        city: 'Quickborn',
        bic: 'COBADEHDXXX',
        server_url: 'https://fints.comdirect.de/fints',
      },
    ]);
  });

  it.each(['', '?q=a', `?q=${'x'.repeat(61)}`, '?q=%20%20%20'])(
    'answers 400 invalid for "%s"',
    async (query: string) => {
      const response: HttpResponse = await get(local.url, query);
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: 'invalid' });
    },
  );

  it('refuses the demo data', async () => {
    const response: HttpResponse = await get(demo.url, '?q=comdirect');
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'demo-mode' });
  });
});
