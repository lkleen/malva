import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  StatementFile,
  StatementImportResult,
  StatementPreviewResponse,
} from '@malva/shared/contracts/statements';
import { UserBusyError } from '../db/user-activity';
import { StatementError } from '../statements/statement';
import { createStatementRouter } from './statements';

interface HttpResponse {
  status: number;
  body: unknown;
}

const FILE: StatementFile = { name: 'a.xml', xml: '<Document/>' };
const PREVIEW: StatementPreviewResponse = { statements: [] };
const RESULT: StatementImportResult = { statements: [], createdAccounts: 0 };

interface FakeStatements {
  failure: Error | null;
  received: readonly StatementFile[] | null;
  preview(files: readonly StatementFile[]): Promise<StatementPreviewResponse>;
  importFiles(files: readonly StatementFile[]): Promise<StatementImportResult>;
}

const fake: FakeStatements = {
  failure: null,
  received: null,
  async preview(files: readonly StatementFile[]): Promise<StatementPreviewResponse> {
    this.received = files;
    if (this.failure !== null) throw this.failure;
    return PREVIEW;
  },
  async importFiles(files: readonly StatementFile[]): Promise<StatementImportResult> {
    this.received = files;
    if (this.failure !== null) throw this.failure;
    return RESULT;
  },
};

let server: ReturnType<Express['listen']>;
let baseUrl: string;

async function post(path: string, body: unknown): Promise<HttpResponse> {
  const response: globalThis.Response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text: string = await response.text();
  return { status: response.status, body: text.length > 0 ? JSON.parse(text) : null };
}

beforeAll(
  () =>
    new Promise<void>((resolve: () => void) => {
      const app: Express = express();
      app.use(express.json());
      app.use('/camt', createStatementRouter({ statements: fake }));
      // eslint-disable-next-line @typescript-eslint/max-params, @typescript-eslint/no-unused-vars
      app.use((err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
        res.status(500).json({ error: 'Internal Server Error' });
      });
      server = app.listen(0, () => {
        const address: AddressInfo | string | null = server.address();
        if (address === null || typeof address === 'string') {
          throw new Error('Test server has no port');
        }
        baseUrl = `http://localhost:${address.port}`;
        resolve();
      });
    }),
);

afterAll(
  () =>
    new Promise<void>((resolve: () => void) => {
      server.close(() => resolve());
    }),
);

beforeEach(() => {
  fake.failure = null;
  fake.received = null;
});

describe.each([
  ['/camt/preview', PREVIEW],
  ['/camt', RESULT],
])('POST %s', (path: string, expected: unknown) => {
  it('answers 200 with the service result', async () => {
    const response: HttpResponse = await post(path, { files: [FILE] });
    expect(response.status).toBe(200);
    expect(response.body).toEqual(expected);
    expect(fake.received).toEqual([FILE]);
  });

  it.each([
    ['no files', { files: [] }],
    ['21 files', { files: Array.from({ length: 21 }, (): StatementFile => FILE) }],
    ['an unknown key', { files: [FILE], extra: 1 }],
    ['an unknown file key', { files: [{ ...FILE, extra: 1 }] }],
    ['an empty xml', { files: [{ name: 'a.xml', xml: '' }] }],
    ['no body files', {}],
  ])('answers 400 for %s', async (_case: string, body: unknown) => {
    const response: HttpResponse = await post(path, body);
    expect(response.status).toBe(400);
    expect(fake.received).toBeNull();
  });

  it('answers 400 invalid-xml with the file', async () => {
    fake.failure = new StatementError('invalid-xml', 'a.xml', 'not well-formed');
    const response: HttpResponse = await post(path, { files: [FILE] });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'invalid-xml',
      file: 'a.xml',
      message: 'not well-formed',
    });
  });

  it('answers 409 ambiguous-account with the file', async () => {
    fake.failure = new StatementError('ambiguous-account', 'a.xml', 'two accounts');
    const response: HttpResponse = await post(path, { files: [FILE] });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'ambiguous-account', file: 'a.xml' });
  });

  it('answers 409 demo-mode', async () => {
    fake.failure = new StatementError('demo-mode', null, 'demo');
    const response: HttpResponse = await post(path, { files: [FILE] });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'demo-mode' });
  });

  it('answers 409 busy', async () => {
    fake.failure = new UserBusyError('alice');
    const response: HttpResponse = await post(path, { files: [FILE] });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'busy' });
  });

  it('hands an unexpected error to the error handler', async () => {
    fake.failure = new Error('boom');
    const response: HttpResponse = await post(path, { files: [FILE] });
    expect(response.status).toBe(500);
  });
});
