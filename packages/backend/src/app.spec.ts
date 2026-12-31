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
import type {
  AppUser,
  DatabaseConnectionSettings,
  DatabaseConnectionTestResponse,
  Me,
  Role,
} from '@malva/shared/contracts/user';
import type { TransactionUpdateRequest } from '@malva/shared/contracts/transactions';
import { createBankServices } from './bank-connections/create-bank-services';
import type { BankServices } from './bank-connections/create-bank-services';
import type { DemoConfig, PostgresConfig } from './config/config';
import type { DataSourceParts } from './data-source';
import { CredentialCrypto } from './db/credential-crypto';
import { currentUser } from './db/database';
import type { Db } from './db/database';
import type { FinanceDatabaseLookup } from './db/finance-database';
import { createTestAppDb, createTestDb } from './db/test-db';
import { createLibFintsSessionFactory } from './fints/lib-fints-session';
import { WITHHELD_MESSAGE } from './logging/error-serializer';
import { getLogger } from './logging/logger';
import { captureLogs } from './logging/testing/capture-logs.fixture';
import type { LogCapture, LogLine } from './logging/testing/capture-logs.fixture';
import { parseTraceparent } from './logging/trace-context';
import { PostgresAppUserRepository } from './repositories/app-user';
import type { AppUserRepository } from './repositories/app-user';
import { createRepositories } from './repositories/create-repositories';
import { PostgresDatabaseConnectionRepository } from './repositories/database-connection';
import type { DatabaseConnectionRepository } from './repositories/database-connection';
import type { Repositories } from './repositories/repositories';
import type { TransactionUpdateResult } from './repositories/transaction';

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
  INITIAL_OWNER: 'canary-user-0',
  INTERNAL_PROXY_SECRET: SECRET,
};

const SETTINGS: DatabaseConnectionSettings = { host: 'h', port: 1, name: 'n', user: 'u' };

/** Large, so the parser's stream events are part of the chain. */
const UPDATE_BODY: TransactionUpdateRequest = {
  expected: { comment: 'x'.repeat(16_000), category_id: null },
  next: { comment: 'y'.repeat(16_000), category_id: null },
};

let db: Db;
let publicDir: string;
let capture: LogCapture;
let server: Server;
let baseUrl: string;
let lastResponse: ServerResponse | null;
/** Runs inside every data request, where the finance database is opened. */
let duringRequest: Mock<() => Promise<void>>;
/** The repositories of the app; a test may spy on them. */
let repositories: Repositories;
/** Whether the finance database is set up. */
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
  repositories = createRepositories({
    appUsers: {
      ...({} as AppUserRepository),
      find: async (username: string): Promise<AppUser | null> =>
        USERS.includes(username) ? { username, role: 'owner', requestedAt: null } : null,
    },
    databaseConnection: {} as DatabaseConnectionRepository,
  });
  // Express decides by this whether it prints errors itself; production must not either.
  vi.stubEnv('NODE_ENV', 'production');
  const app: Express = createApp({
    config,
    publicDir,
    // Demo data: these requests end before a bank service is used.
    bankServices: {} as BankServices,
    about: async (): Promise<About> => ({ version: '1.2.3', build: null }),
    dataSource: {
      repositories,
      financeDatabase: {
        acquire: async (): Promise<FinanceDatabaseLookup> => {
          await duringRequest();
          if (!hasDatabase) return { status: 'unconfigured' };
          return { status: 'configured', database: { db, settings: SETTINGS } };
        },
        status: async () => 'configured',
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
    // Behind the role check, the body parser and the finance database, in the user's context.
    const update: Mock = vi.spyOn(repositories.transactions, 'update');
    update.mockImplementation(async (): Promise<TransactionUpdateResult> => {
      const index: number = USERS.indexOf(currentUser());
      await new Promise<void>((resolve: () => void) => setTimeout(resolve, (index * 7) % 13));
      await db.query('SELECT 1');
      getLogger().info({ marker: index }, 'inside');
      return 'updated';
    });
    const ids: string[] = USERS.map((_user: string, index: number): string =>
      (index + 1).toString(16).padStart(32, 'c'),
    );

    const responses: Response[] = await Promise.all(
      USERS.map((user: string, index: number) =>
        fetch(`${baseUrl}/api/transactions/${index + 1}`, {
          method: 'PATCH',
          headers: { ...signedIn(ids[index], user), 'content-type': 'application/json' },
          body: JSON.stringify(UPDATE_BODY),
        }),
      ),
    );

    expect(responses.map(traceIdOf)).toEqual(ids);
    const lines: LogLine[] = await linesOnceLogged(USERS.length * 2);
    ids.forEach((traceId: string, index: number) => {
      const own: LogLine[] = lines.filter((line: LogLine) => line['traceId'] === traceId);
      expect(own).toHaveLength(2);
      expect(own[0]).toMatchObject({ msg: 'inside', marker: index });
      expect(own[1]).toMatchObject({ req: { url: `/api/transactions/${index + 1}` } });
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
    const forbidden: Response = await fetch(`${baseUrl}/api/accounts`, {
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

// --- Roles ------------------------------------------------------------------------------------

type Minimum = Role | 'anyone';

/**
 * Every route of the app and the least role it needs (`anyone`: signed in, also without a role).
 * This is the "Access rules" table of docs/architecture.md#multi-user, route by route. A new
 * route must be added here.
 */
const MINIMUM_ROLES: Readonly<Record<string, Minimum>> = {
  'GET /api/me': 'anyone',
  'POST /api/access-request': 'anyone',
  'GET /api/about': 'anyone',
  'GET /api/database': 'owner',
  'POST /api/database/test': 'owner',
  'PUT /api/database': 'owner',
  'GET /api/users': 'owner',
  'PUT /api/users/:username': 'owner',
  'DELETE /api/users/:username': 'owner',
  'GET /api/banks': 'owner',
  'GET /api/accounts': 'viewer',
  'PUT /api/accounts/:id/type': 'editor',
  'GET /api/transactions': 'viewer',
  'POST /api/transactions/assign-category': 'editor',
  'PATCH /api/transactions/:id': 'editor',
  'GET /api/categories': 'viewer',
  'POST /api/categories': 'editor',
  'PUT /api/categories/:id': 'editor',
  'GET /api/tax-sections': 'viewer',
  'POST /api/tax-sections': 'editor',
  'PUT /api/tax-sections/:code': 'editor',
  'DELETE /api/tax-sections/:code': 'editor',
  'GET /api/tax-tags': 'viewer',
  'GET /api/settings/date-presets': 'viewer',
  'PUT /api/settings/date-presets': 'viewer',
  'DELETE /api/settings/date-presets': 'viewer',
  'GET /api/settings/table-densities': 'viewer',
  'PUT /api/settings/table-densities': 'viewer',
  'GET /api/bank-connections': 'viewer',
  'GET /api/bank-connections/:id/runs': 'viewer',
  'POST /api/bank-connections/:id/sync': 'editor',
  'GET /api/bank-connections/:id/sync': 'editor',
  'POST /api/bank-connections/:id/sync/tan': 'editor',
  'POST /api/bank-connections/setup': 'owner',
  'GET /api/bank-connections/setup': 'owner',
  'POST /api/bank-connections/setup/tan-method': 'owner',
  'POST /api/bank-connections/setup/tan': 'owner',
  'POST /api/bank-connections/setup/complete': 'owner',
  'DELETE /api/bank-connections/setup': 'owner',
  'GET /api/bank-connections/:id/tan-methods': 'owner',
  'PUT /api/bank-connections/:id/settings': 'owner',
  'PUT /api/bank-connections/:id/pin': 'owner',
  'DELETE /api/bank-connections/:id/pin': 'owner',
  'GET /api/bank-connections/:id/accounts': 'owner',
  'PUT /api/bank-connections/:id/accounts': 'owner',
  'DELETE /api/bank-connections/:id': 'owner',
  'POST /api/import/camt/preview': 'owner',
  'POST /api/import/camt': 'owner',
  'GET /api/import/status': 'owner',
  'POST /api/import/hibiscus/test': 'owner',
  'POST /api/import/hibiscus': 'owner',
};

const RANK: Readonly<Record<Minimum, number>> = { anyone: 0, viewer: 1, editor: 2, owner: 3 };

/** One user per role; `nobody` has none. */
const USER_OF: Readonly<Record<Minimum, string>> = {
  anyone: 'nobody@example.com',
  viewer: 'viewer@example.com',
  editor: 'editor@example.com',
  owner: 'owner@example.com',
};

/** The parts of Express 4's router internals the walk reads. */
interface Layer {
  readonly regexp: RegExp & { readonly fast_slash?: boolean };
  readonly route?: { readonly path: string; readonly methods: Readonly<Record<string, boolean>> };
  readonly handle: { readonly stack?: readonly Layer[] };
}

/** The path a router is mounted at, read back from the expression Express made of it. */
function mountPathOf(layer: Layer): string {
  if (layer.regexp.fast_slash === true) return '';
  const path: string | undefined = /^\^((?:\\\/[a-z-]+)+)\\\/\?\(\?=\\\/\|\$\)$/.exec(
    layer.regexp.source,
  )?.[1];
  if (path === undefined) throw new Error(`Cannot read the mount path ${layer.regexp.source}`);
  return path.replaceAll('\\/', '/');
}

/** Every route below `stack` as `METHOD /path`. */
function routesOf(stack: readonly Layer[], prefix: string = ''): string[] {
  return stack.flatMap((layer: Layer): string[] => {
    const { route } = layer;
    if (route !== undefined) {
      const path: string = `${prefix}${route.path === '/' ? '' : route.path}`;
      return Object.keys(route.methods).map(
        (method: string): string => `${method.toUpperCase()} ${path}`,
      );
    }
    if (layer.handle.stack === undefined) return [];
    return routesOf(layer.handle.stack, `${prefix}${mountPathOf(layer)}`);
  });
}

describe('roles', () => {
  const rolesConfig: PostgresConfig = {
    DATA_SOURCE: 'postgres',
    LOG_LEVEL: 'trace',
    PORT: 0,
    AUTH_HEADER_USER: 'X-Forwarded-User',
    INITIAL_OWNER: 'initial@example.com',
    INTERNAL_PROXY_SECRET: SECRET,
    DB_HOST: 'unused',
    DB_PORT: 5432,
    DB_NAME: 'unused',
    DB_USER: 'unused',
    DB_PASSWORD: 'unused',
    CREDENTIALS_KEY: randomBytes(32),
    ALLOWED_DB_HOSTS: [{ host: 'finance-db', port: null }],
  };
  const DATABASE_BODY: object = {
    host: 'finance-db',
    port: 5432,
    name: 'malva',
    user: 'malva',
    password: 'db-password',
  };

  let appDb: Db;
  let appUsers: PostgresAppUserRepository;
  let databaseConnection: PostgresDatabaseConnectionRepository;
  let rolesApp: Express;
  let rolesServer: Server;
  let acquire: Mock<() => Promise<FinanceDatabaseLookup>>;
  let testDatabase: Mock<() => Promise<DatabaseConnectionTestResponse>>;
  const crypto: CredentialCrypto = new CredentialCrypto(rolesConfig.CREDENTIALS_KEY);

  /** Starts the app on the current app database, as after a restart with this `INITIAL_OWNER`. */
  async function start(initialOwner: string): Promise<void> {
    const startConfig: PostgresConfig = { ...rolesConfig, INITIAL_OWNER: initialOwner };
    const dataSource: DataSourceParts = {
      repositories: createRepositories({ appUsers, databaseConnection }),
      financeDatabase: {
        acquire,
        status: async () =>
          (await databaseConnection.get()) === null ? 'unconfigured' : 'configured',
        invalidate: () => undefined,
      },
      crypto,
      allowedDbHosts: startConfig.ALLOWED_DB_HOSTS,
      testDatabase,
    };
    rolesApp = createApp({
      config: startConfig,
      dataSource,
      bankServices: createBankServices({
        config: startConfig,
        dataSource,
        sessions: createLibFintsSessionFactory({ productId: null, productVersion: '1.0' }),
      }),
      about: async (): Promise<About> => ({ version: '1.2.3', build: null }),
      publicDir: join(publicDir, 'missing'),
    });
    rolesServer = createServer(rolesApp);
    await new Promise<void>((resolve: () => void) => rolesServer.listen(0, '127.0.0.1', resolve));
  }

  async function stop(): Promise<void> {
    rolesServer.closeAllConnections();
    await new Promise<void>((resolve: () => void) => rolesServer.close(() => resolve()));
  }

  /** Sends `METHOD /path` as `user`, writes with an empty JSON body unless given one. */
  async function send(user: string, route: string, body: object = {}): Promise<Response> {
    const [method, path] = route.split(' ');
    if (method === undefined || path === undefined) throw new Error(`Not a route: ${route}`);
    const { port } = rolesServer.address() as AddressInfo;
    return fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { ...signedIn(TRACE_ID, user), 'content-type': 'application/json' },
      ...(method === 'GET' || method === 'HEAD' ? {} : { body: JSON.stringify(body) }),
    });
  }

  async function me(user: string): Promise<Me> {
    return (await (await send(user, 'GET /api/me')).json()) as Me;
  }

  async function storeConnection(savedBy: string): Promise<void> {
    await databaseConnection.save({
      settings: SETTINGS,
      password: crypto.encrypt('stored-password'),
      savedBy,
    });
  }

  /** Setup is done, and there is one user per role. */
  async function seedUsers(): Promise<void> {
    await storeConnection(USER_OF.owner);
    for (const role of ['viewer', 'editor'] as const) {
      await appUsers.requestAccess(USER_OF[role]);
      await appUsers.setRole(USER_OF[role], role);
    }
  }

  beforeAll(async () => {
    appDb = await createTestAppDb();
    appUsers = new PostgresAppUserRepository(appDb);
    databaseConnection = new PostgresDatabaseConnectionRepository(appDb);
  });

  afterAll(async () => {
    await appDb.close();
  });

  beforeEach(async () => {
    await appDb.execute('DELETE FROM app_users');
    await appDb.execute('DELETE FROM database_connection');
    acquire = vi.fn(async (): Promise<FinanceDatabaseLookup> => {
      if ((await databaseConnection.get()) === null) return { status: 'unconfigured' };
      return { status: 'configured', database: { db, settings: SETTINGS } };
    });
    testDatabase = vi.fn().mockResolvedValue({ ok: true, schema: 'empty', error: null });
    await start('initial@example.com');
  });

  afterEach(async () => {
    await stop();
  });

  it('has an expected minimum role for every route, and no other', () => {
    const { stack } = (rolesApp as unknown as { _router: { stack: readonly Layer[] } })._router;

    expect(routesOf(stack).sort()).toEqual(Object.keys(MINIMUM_ROLES).sort());
  });

  describe.each(Object.entries(MINIMUM_ROLES))('%s', (route: string, minimum: Minimum) => {
    const sample: string = route
      .replace(':username', 'ghost%40example.com')
      .replace(':id', '999')
      .replace(':code', '999');
    const spellings: string[] = [
      sample,
      `${sample.toUpperCase()}/`,
      ...(sample.startsWith('GET ') ? [sample.replace('GET ', 'HEAD ')] : []),
    ];

    it.each(spellings)(`as %s is for ${minimum}`, async (spelling: string) => {
      await seedUsers();

      for (const role of ['anyone', 'viewer', 'editor', 'owner'] as const) {
        acquire.mockClear();
        const response: Response = await send(USER_OF[role], spelling);
        const text: string = await response.text();
        const what: string = `${spelling} as ${role}: ${response.status} ${text}`;

        if (RANK[role] >= RANK[minimum]) {
          // Reached its handler: refused by the handler at most, for the empty body or unknown id.
          expect([401, 403, 500], what).not.toContain(response.status);
          expect(text, what).not.toContain('"Not Found"');
          continue;
        }
        expect(response.status, what).toBe(403);
        if (!spelling.startsWith('HEAD ')) {
          const error: string = role === 'anyone' ? 'access-required' : 'role-not-sufficient';
          expect(JSON.parse(text), what).toEqual({ error });
        }
        if (role === 'anyone') expect(acquire, what).not.toHaveBeenCalled();
      }
    });
  });

  it('answers an unknown path without a role like any other', async () => {
    await seedUsers();

    expect((await send(USER_OF.anyone, 'GET /api/nowhere')).status).toBe(403);
    expect((await send(USER_OF.viewer, 'GET /api/nowhere')).status).toBe(404);
  });

  it('does not read the body of a user without a role', async () => {
    await seedUsers();
    const malformed = async (user: string): Promise<number> => {
      const { port } = rolesServer.address() as AddressInfo;
      const response: Response = await fetch(`http://127.0.0.1:${port}/api/categories`, {
        method: 'POST',
        headers: { ...signedIn(TRACE_ID, user), 'content-type': 'application/json' },
        body: '{"broken": ',
      });
      return response.status;
    };

    expect(await malformed(USER_OF.anyone)).toBe(403);
    expect(await malformed(USER_OF.editor)).toBe(400);
  });

  it('fails the request when the role cannot be looked up', async () => {
    await seedUsers();
    vi.spyOn(appUsers, 'find').mockRejectedValue(new Error('app db down'));

    expect((await send(USER_OF.owner, 'GET /api/accounts')).status).toBe(500);
    expect((await send(USER_OF.owner, 'GET /api/users')).status).toBe(500);
    expect(acquire).not.toHaveBeenCalled();
  });

  it('applies a changed or removed role to the very next request', async () => {
    await seedUsers();
    const write: string = 'POST /api/categories';
    expect((await send(USER_OF.viewer, write)).status).toBe(403);

    const path: string = `/api/users/${encodeURIComponent(USER_OF.viewer)}`;
    expect((await send(USER_OF.owner, `PUT ${path}`, { role: 'editor' })).status).toBe(204);
    expect((await send(USER_OF.viewer, write)).status).toBe(400);

    expect((await send(USER_OF.owner, `PUT ${path}`, { role: 'viewer' })).status).toBe(204);
    expect((await send(USER_OF.viewer, write)).status).toBe(403);

    expect((await send(USER_OF.owner, `DELETE ${path}`)).status).toBe(204);
    const refused: Response = await send(USER_OF.viewer, 'GET /api/accounts');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'access-required' });
  });

  it('keeps usernames out of the log when a role is changed', async () => {
    await seedUsers();

    for (const prefix of ['/api/users/', '/API/Users/']) {
      const path: string = `${prefix}${encodeURIComponent(USER_OF.viewer)}`;
      await send(USER_OF.owner, `PUT ${path}?q=1`, { role: 'editor' });
    }
    await send(USER_OF.owner, `DELETE /api/users/${encodeURIComponent(USER_OF.viewer)}`);

    const lines: LogLine[] = await linesOnceLogged(6);
    expect(lines.map((line: LogLine) => line['msg'])).toEqual([
      'The role of a user was set',
      'request completed',
      'The role of a user was set',
      'request completed',
      'A user or access request was removed',
      'request completed',
    ]);
    expect(lines[1]).toMatchObject({ req: { method: 'PUT', url: '/api/users/:username' } });
    expect(capture.text()).not.toMatch(/viewer|owner@|example\.com/);
  });

  describe('INITIAL_OWNER', () => {
    const INITIAL: string = 'initial@example.com';

    it('is owner until setup, and the only one with a role', async () => {
      await appUsers.requestAccess('early@example.com');
      await appUsers.setRole('early@example.com', 'owner');

      expect(await me(INITIAL)).toEqual({
        user: INITIAL,
        role: 'owner',
        accessRequested: false,
        database: 'unconfigured',
        dataSource: 'postgres',
      });
      expect((await me('early@example.com')).role).toBeNull();
      expect((await me('Initial@example.com')).role).toBeNull();
      expect((await send(INITIAL, 'GET /api/accounts')).status).toBe(409);
    });

    it('nobody else can test or save a connection before setup', async () => {
      for (const route of ['PUT /api/database', 'POST /api/database/test']) {
        const response: Response = await send('other@example.com', route, DATABASE_BODY);
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({ error: 'access-required' });
      }
      expect(testDatabase).not.toHaveBeenCalled();
      expect(await databaseConnection.get()).toBeNull();
    });

    it('becomes a stored owner with the first save, also with an open request', async () => {
      await appUsers.requestAccess(INITIAL);
      await send('waiting@example.com', 'POST /api/access-request');
      expect((await me('waiting@example.com')).accessRequested).toBe(true);

      expect((await send(INITIAL, 'PUT /api/database', DATABASE_BODY)).status).toBe(204);

      expect((await appUsers.find(INITIAL))?.role).toBe('owner');
      expect(await me(INITIAL)).toMatchObject({ role: 'owner', database: 'configured' });
      // A request from before setup is still open and still no role.
      expect(await me('waiting@example.com')).toMatchObject({ role: null, accessRequested: true });
      expect((await send(INITIAL, 'GET /api/accounts')).status).toBe(200);
    });

    it('has no effect any more after setup', async () => {
      await send(INITIAL, 'PUT /api/database', DATABASE_BODY);
      await stop();
      await start('second@example.com');

      expect((await me('second@example.com')).role).toBeNull();
      expect((await send('second@example.com', 'PUT /api/database', DATABASE_BODY)).status).toBe(
        403,
      );
      expect((await me(INITIAL)).role).toBe('owner');
    });

    it('stays without a role after being removed', async () => {
      await seedUsers();

      expect((await me(INITIAL)).role).toBeNull();
      expect((await send(INITIAL, 'GET /api/users')).status).toBe(403);
    });

    it('loses the race against a setup completed while its connection is tested', async () => {
      testDatabase.mockImplementation(async (): Promise<DatabaseConnectionTestResponse> => {
        await storeConnection('faster@example.com');
        return { ok: true, schema: 'empty', error: null };
      });

      const response: Response = await send(INITIAL, 'PUT /api/database', DATABASE_BODY);

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: 'access-required' });
      expect(await appUsers.list()).toEqual([
        { username: 'faster@example.com', role: 'owner', requestedAt: null },
      ]);
      expect(await databaseConnection.get()).toMatchObject({ settings: SETTINGS, version: 0 });
    });
  });
});

describe('demo data', () => {
  it('gives a second user no role and no way to get one', async () => {
    const headers: HeadersInit = signedIn(TRACE_ID, 'canary-stranger');

    const me: Response = await fetch(`${baseUrl}/api/me`, { headers });
    const request: Response = await fetch(`${baseUrl}/api/access-request`, {
      method: 'POST',
      headers,
    });

    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ role: null, accessRequested: false });
    expect(request.status).toBe(409);
    expect(await request.json()).toEqual({ error: 'demo-mode' });
  });
});
