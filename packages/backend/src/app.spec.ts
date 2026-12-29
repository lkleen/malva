import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import type { ClientRequest, IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { createApp } from './app';
import type { About } from '@malva/shared/contracts/about';
import type { BankServices } from './bank-connections/create-bank-services';
import type { DemoConfig } from './config/config';
import { CredentialCrypto } from './db/credential-crypto';
import type { Db } from './db/database';
import { createTestDb } from './db/test-db';
import { WITHHELD_MESSAGE } from './logging/error-serializer';
import { getLogger } from './logging/logger';
import { captureLogs } from './logging/testing/capture-logs.fixture';
import type { LogCapture, LogLine } from './logging/testing/capture-logs.fixture';
import { parseTraceparent } from './logging/trace-context';
import type { AppUserRepository } from './repositories/app-user';
import { createRepositories } from './repositories/create-repositories';

const SECRET: string = 'canary-proxy-secret';
const USERS: readonly string[] = Array.from(
  { length: 20 },
  (_value: unknown, index: number): string => `canary-user-${index}`,
);
const TRACE_ID: string = 'a1'.repeat(16);

const config: DemoConfig = {
  DATA_SOURCE: 'demo',
  LOG_LEVEL: 'trace',
  PORT: 0,
  AUTH_HEADER_USER: 'X-Forwarded-User',
  ALLOWED_USERS: [...USERS],
  INTERNAL_PROXY_SECRET: SECRET,
};

let db: Db;
let publicDir: string;
let capture: LogCapture;
let server: Server;
let baseUrl: string;
let lastResponse: ServerResponse | null;
/** Runs inside every data request, where the user's database is looked up. */
let duringRequest: Mock<(user: string) => Promise<void>>;
/** Whether the signed-in user has a database set up. */
let hasDatabase: boolean;

function traceparent(traceId: string): string {
  return `00-${traceId}-${'b2'.repeat(8)}-01`;
}

function signedIn(traceId: string = TRACE_ID, user: string = 'canary-user-0'): HeadersInit {
  return {
    'x-forwarded-user': user,
    'x-internal-auth-secret': SECRET,
    traceparent: traceparent(traceId),
  };
}

function traceIdOf(response: Response): string {
  const traceId: string | null = parseTraceparent(response.headers.get('traceparent') ?? '');
  if (traceId === null) throw new Error('The response has no valid traceparent header');
  return traceId;
}

/** The line is written once the response has ended, which can be just after the client read it. */
async function linesOnceLogged(count: number): Promise<LogLine[]> {
  await vi.waitFor(() => expect(capture.lines().length).toBeGreaterThanOrEqual(count));
  // Gives a wrong extra line the chance to show up.
  await new Promise<void>((resolve: () => void) => setTimeout(resolve, 20));
  expect(capture.lines()).toHaveLength(count);
  return capture.lines();
}

beforeAll(async () => {
  db = await createTestDb();
  publicDir = mkdtempSync(join(tmpdir(), 'malva-app-'));
  writeFileSync(join(publicDir, 'index.html'), '<title>Malva</title>');
});

afterAll(async () => {
  await db.close();
  rmSync(publicDir, { recursive: true, force: true });
});

beforeEach(async () => {
  capture = captureLogs();
  duringRequest = vi.fn().mockResolvedValue(undefined);
  lastResponse = null;
  hasDatabase = true;
  // Express decides by this whether it prints errors itself; production must not either.
  vi.stubEnv('NODE_ENV', 'production');
  const app: Express = createApp({
    config,
    publicDir,
    // Demo data: these requests end before a bank service is used.
    bankServices: {} as BankServices,
    about: async (): Promise<About> => ({ version: '1.2.3', build: null }),
    dataSource: {
      repositories: createRepositories({} as AppUserRepository),
      databases: {
        acquire: async (user: string) => {
          await duringRequest(user);
          if (!hasDatabase) return { status: 'unconfigured' };
          return {
            status: 'configured',
            database: { db, settings: { host: 'h', port: 1, name: 'n', user: 'u' } },
          };
        },
        databaseStatus: async () => 'configured',
        listUsersWithDatabase: async () => [],
        invalidate: () => undefined,
      },
      crypto: new CredentialCrypto(randomBytes(32)),
      allowedDbHosts: [],
      testDatabase: async () => ({ ok: false, schema: null, error: 'unused' }),
    },
  });
  server = createServer((req: IncomingMessage, res: ServerResponse): void => {
    lastResponse = res;
    app(req, res);
  });
  await new Promise<void>((resolve: () => void) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve: () => void) => server.close(() => resolve()));
});

describe('trace ids', () => {
  it('keeps a valid id, echoes it and writes one completion line', async () => {
    const response: Response = await fetch(`${baseUrl}/api/accounts?iban=canary-query`, {
      headers: signedIn(),
    });

    expect(response.status).toBe(200);
    expect(traceIdOf(response)).toBe(TRACE_ID);
    expect(await linesOnceLogged(1)).toEqual([
      {
        level: 'info',
        time: expect.any(String),
        service: 'malva-backend',
        traceId: TRACE_ID,
        req: { method: 'GET', url: '/api/accounts' },
        res: { statusCode: 200 },
        responseTime: expect.any(Number),
        msg: 'request completed',
      },
    ]);
    expect(capture.text()).not.toContain('canary');
  });

  it.each([
    ['missing', undefined],
    ['invalid', 'canary-header'],
    ['invalid', `00-${'0'.repeat(32)}-${'b2'.repeat(8)}-01`],
  ])('replaces an id that is %s (%s) and warns', async (reason: string, header?: string) => {
    const response: Response = await fetch(`${baseUrl}/api/me`, {
      headers: header === undefined ? {} : { traceparent: header },
    });

    const traceId: string = traceIdOf(response);
    const lines: LogLine[] = await linesOnceLogged(2);
    expect(lines[0]).toMatchObject({ level: 'warn', reason, traceId });
    expect(lines[1]).toMatchObject({ level: 'info', traceId });
    expect(capture.text()).not.toContain('canary');
  });

  it('never mixes up the ids of concurrent requests', async () => {
    duringRequest.mockImplementation(async (user: string): Promise<void> => {
      const index: number = USERS.indexOf(user);
      await new Promise<void>((resolve: () => void) => setTimeout(resolve, (index * 7) % 13));
      await db.query('SELECT 1');
      getLogger().info({ marker: index }, 'inside');
    });
    const ids: string[] = USERS.map((_user: string, index: number): string =>
      (index + 1).toString(16).padStart(32, 'c'),
    );

    const responses: Response[] = await Promise.all(
      USERS.map((user: string, index: number) =>
        // A body, so the parser's stream events are part of the chain.
        fetch(`${baseUrl}/api/transactions/${index}`, {
          method: 'PATCH',
          headers: { ...signedIn(ids[index], user), 'content-type': 'application/json' },
          body: JSON.stringify({ filler: 'x'.repeat(50_000) }),
        }),
      ),
    );

    expect(responses.map(traceIdOf)).toEqual(ids);
    const lines: LogLine[] = await linesOnceLogged(USERS.length * 2);
    ids.forEach((traceId: string, index: number) => {
      const own: LogLine[] = lines.filter((line: LogLine) => line['traceId'] === traceId);
      expect(own).toHaveLength(2);
      expect(own[0]).toMatchObject({ msg: 'inside', marker: index });
      expect(own[1]).toMatchObject({ req: { url: `/api/transactions/${index}` } });
    });
    // Counted in the text: parsing the JSON would hide a duplicate key.
    expect(capture.text().split('"traceId"')).toHaveLength(lines.length + 1);
  });

  it('exposes the header to other origins', async () => {
    const response: Response = await fetch(`${baseUrl}/api/me`, { headers: signedIn() });

    expect(response.headers.get('access-control-expose-headers')).toBe('traceparent');
  });
});

describe('refused and unknown requests', () => {
  it('gives a 401 an id and logs it as info', async () => {
    const response: Response = await fetch(`${baseUrl}/api/me`, {
      headers: { 'x-internal-auth-secret': 'canary-guess', traceparent: traceparent(TRACE_ID) },
    });

    expect(response.status).toBe(401);
    expect(traceIdOf(response)).toBe(TRACE_ID);
    expect(await linesOnceLogged(1)).toMatchObject([
      { level: 'info', traceId: TRACE_ID, res: { statusCode: 401 } },
    ]);
    expect(capture.text()).not.toContain('canary');
  });

  it('gives a 403 and an unknown route an id, without naming the user', async () => {
    const forbidden: Response = await fetch(`${baseUrl}/api/me`, {
      headers: signedIn(TRACE_ID, 'canary-stranger'),
    });
    const unknown: Response = await fetch(`${baseUrl}/api/nowhere`, { headers: signedIn() });

    expect([forbidden.status, unknown.status]).toEqual([403, 404]);
    expect([traceIdOf(forbidden), traceIdOf(unknown)]).toEqual([TRACE_ID, TRACE_ID]);
    const lines: LogLine[] = await linesOnceLogged(2);
    expect(lines.map((line: LogLine) => line['level'])).toEqual(['info', 'info']);
    expect(capture.text()).not.toContain('canary');
  });
});

describe('failed requests', () => {
  it('logs a constraint violation once, findable by the id of the response, without values', async () => {
    duringRequest.mockImplementation(async (): Promise<void> => {
      const insert: string = `INSERT INTO accounts (id, holder_name, account_number, currency)
        OVERRIDING SYSTEM VALUE VALUES (77, $1, $2, 'EUR')`;
      await db.execute(insert, ['canary-holder', 'canary-iban']);
      await db.execute(insert, ['canary-holder', 'canary-iban']);
    });

    const response: Response = await fetch(`${baseUrl}/api/accounts`, { headers: signedIn() });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Internal Server Error' });
    expect(await linesOnceLogged(1)).toMatchObject([
      {
        level: 'error',
        traceId: traceIdOf(response),
        res: { statusCode: 500 },
        err: { code: '23505', table: 'accounts', message: WITHHELD_MESSAGE },
        msg: 'request failed',
      },
    ]);
    expect(capture.text()).not.toContain('canary');
  });

  it('answers malformed JSON with 400 and logs it as refused, without any of the PIN in it', async () => {
    const response: Response = await fetch(`${baseUrl}/api/bank-connections`, {
      method: 'POST',
      headers: { ...signedIn(), 'content-type': 'application/json' },
      body: '{"pin": canary-pin-98765}',
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid request' });
    expect(traceIdOf(response)).toBe(TRACE_ID);
    expect(await linesOnceLogged(1)).toMatchObject([
      {
        level: 'info',
        traceId: TRACE_ID,
        res: { statusCode: 400 },
        err: { type: 'SyntaxError', message: WITHHELD_MESSAGE },
        msg: 'request completed',
      },
    ]);
    expect(capture.text()).not.toMatch(/canary|98765|"pin/);
  });

  it('answers a body over the limit with 413', async () => {
    const response: Response = await fetch(`${baseUrl}/api/bank-connections`, {
      method: 'POST',
      headers: { ...signedIn(), 'content-type': 'application/json' },
      body: JSON.stringify({ filler: 'x'.repeat(10 * 1024 * 1024) }),
    });

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'Request too large' });
    expect(await linesOnceLogged(1)).toMatchObject([{ level: 'info', res: { statusCode: 413 } }]);
  });

  it('answers a broken escape in the path with 400', async () => {
    const response: Response = await fetch(`${baseUrl}/api/tax-sections/%zz`, {
      method: 'DELETE',
      headers: signedIn(),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid request' });
    expect(await linesOnceLogged(1)).toMatchObject([{ level: 'info', res: { statusCode: 400 } }]);
  });

  it('refuses a malformed body without a login as 401, unread', async () => {
    const response: Response = await fetch(`${baseUrl}/api/bank-connections`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"pin": ',
    });

    expect(response.status).toBe(401);
  });

  it('keeps 500 for an error of ours that happens to carry a 4xx status', async () => {
    duringRequest.mockImplementation(async (): Promise<void> => {
      throw Object.assign(new Error('from a library'), { status: 404 });
    });

    const response: Response = await fetch(`${baseUrl}/api/accounts`, { headers: signedIn() });

    expect(response.status).toBe(500);
    expect(await linesOnceLogged(1)).toMatchObject([{ level: 'error', msg: 'request failed' }]);
  });

  it('logs an error after the headers were sent once, and closes the connection', async () => {
    const consoleError: Mock = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    duringRequest.mockImplementation(async (): Promise<void> => {
      lastResponse?.write('partial');
      throw new Error('broke off');
    });

    await expect(
      fetch(`${baseUrl}/api/accounts`, { headers: signedIn() }).then((response: Response) =>
        response.text(),
      ),
    ).rejects.toThrow();

    expect(await linesOnceLogged(1)).toMatchObject([
      { level: 'error', traceId: TRACE_ID, err: { message: 'broke off' } },
    ]);
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe('client aborts', () => {
  it('logs a client that left as info without a status, and a later error once', async () => {
    let fail: (error: Error) => void = (): void => undefined;
    duringRequest.mockReturnValue(
      new Promise<void>((_resolve: () => void, reject: (error: Error) => void) => {
        fail = reject;
      }),
    );
    const controller: AbortController = new AbortController();
    const pending: Promise<Response> = fetch(`${baseUrl}/api/accounts`, {
      headers: signedIn(),
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(duringRequest).toHaveBeenCalled());

    controller.abort();
    await expect(pending).rejects.toThrow();

    const [aborted]: LogLine[] = await linesOnceLogged(1);
    expect(aborted).toMatchObject({ level: 'info', traceId: TRACE_ID, msg: 'request aborted' });
    expect(aborted).not.toHaveProperty('res');

    fail(new Error('the work failed anyway'));

    expect((await linesOnceLogged(2))[1]).toMatchObject({
      level: 'error',
      traceId: TRACE_ID,
      err: { message: 'the work failed anyway' },
    });
  });

  it('does not report a client that left while sending its body as an error', async () => {
    const upload: ClientRequest = httpRequest(`${baseUrl}/api/bank-connections`, {
      method: 'POST',
      headers: {
        ...(signedIn() as Record<string, string>),
        'content-type': 'application/json',
        'content-length': '1000',
      },
    });
    upload.on('error', (): void => undefined);
    upload.write('{"pin": "canary');
    await vi.waitFor(() => expect(lastResponse).not.toBeNull());

    upload.destroy();

    const [line]: LogLine[] = await linesOnceLogged(1);
    expect(line).toMatchObject({ level: 'info', traceId: TRACE_ID, msg: 'request aborted' });
    expect(line).not.toHaveProperty('res');
    expect(line).not.toHaveProperty('err');
  });
});

describe('static files and the app shell', () => {
  it('are served with an id but not logged', async () => {
    const responses: Response[] = [
      await fetch(`${baseUrl}/index.html`),
      await fetch(`${baseUrl}/accounts?q=canary`),
    ];

    expect(responses.map((response: Response) => response.status)).toEqual([200, 200]);
    responses.forEach((response: Response) => expect(traceIdOf(response)).toHaveLength(32));
    await linesOnceLogged(0);
  });

  it('are logged when the path cannot be read', async () => {
    const response: Response = await fetch(`${baseUrl}/%E0`);

    expect(response.status).toBe(400);
    expect(await linesOnceLogged(1)).toMatchObject([
      { level: 'info', traceId: traceIdOf(response), req: { method: 'GET', url: '/%E0' } },
    ]);
  });
});

describe('GET /api/about', () => {
  it('answers which Malva runs for a signed-in user', async () => {
    const response: Response = await fetch(`${baseUrl}/api/about`, { headers: signedIn() });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: '1.2.3', build: null });
  });

  it('refuses a request without the proxy secret the same way as the other routes', async () => {
    const about: Response = await fetch(`${baseUrl}/api/about`, {
      headers: { 'x-forwarded-user': 'canary-user-0' },
    });
    const accounts: Response = await fetch(`${baseUrl}/api/accounts`, {
      headers: { 'x-forwarded-user': 'canary-user-0' },
    });

    expect(about.status).toBe(401);
    expect(about.status).toBe(accounts.status);
  });

  it('answers a user without a database', async () => {
    hasDatabase = false;
    const response: Response = await fetch(`${baseUrl}/api/about`, { headers: signedIn() });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: '1.2.3', build: null });
  });
});
