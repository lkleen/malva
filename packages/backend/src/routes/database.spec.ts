import { randomBytes } from 'node:crypto';
import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type {
  DatabaseConnectionTestResponse,
  DatabaseConnectionUpdateRequest,
} from '@malva/shared/contracts/user';

import type { DatabaseConnectionTarget } from '../db/connection';
import { SchemaTooNewError } from '../db/migrations/migration';
import { BusyError, isBusy, isReconfiguring, markBusy, unmarkBusy } from '../db/activity';
import type { Access, AccessResolver } from '../middleware/access';
import type {
  DatabaseConnectionRepository,
  DatabaseConnectionWrite,
} from '../repositories/database-connection';
import { CredentialCrypto } from '../db/credential-crypto';
import { createDatabaseRouter } from './database';
import type { DatabaseRouterDeps } from './database';

interface HttpResponse {
  status: number;
  body: unknown;
  text: string;
}

const PASSWORD = 'db-pass-4711-secret';
const STORED_PASSWORD = 'stored-pass-0815';
const USER = 'alice';

const crypto: CredentialCrypto = new CredentialCrypto(randomBytes(32));
const invalidate: Mock<() => void> = vi.fn();
const resolveAccess: Mock<AccessResolver> = vi.fn();
const databaseConnection: {
  get: Mock<DatabaseConnectionRepository['get']>;
  save: Mock<DatabaseConnectionRepository['save']>;
} = { get: vi.fn(), save: vi.fn() };
let test: Mock<(target: DatabaseConnectionTarget) => Promise<DatabaseConnectionTestResponse>>;
let server: ReturnType<Express['listen']>;
let baseUrl: string;

const withoutPassword: DatabaseConnectionUpdateRequest = {
  host: 'User-DB',
  port: 5432,
  name: 'alice',
  user: 'alice',
};
const request: DatabaseConnectionUpdateRequest = { ...withoutPassword, password: PASSWORD };

async function send(method: string, path: string, body?: unknown): Promise<HttpResponse> {
  const response: globalThis.Response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text: string = await response.text();
  return { status: response.status, body: text.length > 0 ? JSON.parse(text) : null, text };
}

function storePassword(): void {
  databaseConnection.get.mockResolvedValue({
    settings: { host: 'user-db', port: 5432, name: 'alice', user: 'alice' },
    password: crypto.encrypt(STORED_PASSWORD),
    version: 3,
  });
}

beforeAll(
  () =>
    new Promise<void>((resolve: () => void) => {
      const app: Express = express();
      app.use(express.json());
      // Stands in for `auth`, which sets `res.locals.user`.
      app.use((_req: Request, res: Response, next: NextFunction): void => {
        res.locals['user'] = USER;
        next();
      });
      const deps: DatabaseRouterDeps = {
        financeDatabase: { invalidate },
        databaseConnection,
        resolveAccess,
        crypto,
        allowedHosts: [
          { host: 'user-db', port: null },
          { host: '10.0.0.5', port: 5433 },
        ],
        test: (target: DatabaseConnectionTarget) => test(target),
        dataSource: 'postgres',
      };
      app.use('/database', createDatabaseRouter(deps));
      app.use('/demo/database', createDatabaseRouter({ ...deps, dataSource: 'demo' }));
      app.use('/local/database', createDatabaseRouter({ ...deps, dataSource: 'local' }));
      // eslint-disable-next-line @typescript-eslint/max-params, @typescript-eslint/no-unused-vars
      app.use((err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
        res.status(500).json({ error: 'Internal Server Error' });
      });
      server = app.listen(0, () => {
        const address = server.address();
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
  vi.resetAllMocks();
  databaseConnection.get.mockResolvedValue(null);
  resolveAccess.mockResolvedValue({ role: 'owner', accessRequested: false });
  test = vi.fn().mockResolvedValue({ ok: true, schema: 'malva', error: null });
});

afterEach(() => {
  // Leaves no busy mark behind for the next test.
  while (isBusy()) unmarkBusy();
});

describe('GET /database', () => {
  it('answers null and the allowlist before the database is set up', async () => {
    const response: HttpResponse = await send('GET', '/database');

    expect(response).toMatchObject({
      status: 200,
      body: { database: null, allowedHosts: ['user-db', '10.0.0.5:5433'] },
    });
  });

  it('returns the settings with passwordSet and never the password', async () => {
    storePassword();

    const response: HttpResponse = await send('GET', '/database');

    expect(response.body).toEqual({
      database: {
        host: 'user-db',
        port: 5432,
        name: 'alice',
        user: 'alice',
        passwordSet: true,
      },
      allowedHosts: ['user-db', '10.0.0.5:5433'],
    });
    expect(response.text).not.toContain(STORED_PASSWORD);
  });
});

describe('POST /database/test', () => {
  it('tests the sent settings and passes the result through', async () => {
    test.mockResolvedValue({ ok: true, schema: 'empty', error: null });

    const response: HttpResponse = await send('POST', '/database/test', request);

    expect(response).toMatchObject({
      status: 200,
      body: { ok: true, schema: 'empty', error: null },
    });
    expect(test).toHaveBeenCalledWith({ ...request, host: 'User-DB' });
  });

  it('uses the stored password when none is sent', async () => {
    storePassword();
    await send('POST', '/database/test', withoutPassword);

    expect(test.mock.calls[0]?.[0].password).toBe(STORED_PASSWORD);
  });

  it.each([
    ['an unknown host', { host: 'evil-db' }],
    ['a host that only ends like an allowed one', { host: 'x.user-db' }],
    ['an allowed host on another port', { host: '10.0.0.5', port: 5432 }],
  ])('rejects %s with host-not-allowed', async (_label: string, change: object) => {
    const response: HttpResponse = await send('POST', '/database/test', {
      ...request,
      ...change,
    });

    expect(response).toMatchObject({ status: 400, body: { error: 'host-not-allowed' } });
    expect(test).not.toHaveBeenCalled();
  });

  it('answers 409 schema-too-new for a newer Malva schema', async () => {
    test.mockRejectedValue(new SchemaTooNewError(2, 1));

    const response: HttpResponse = await send('POST', '/database/test', request);

    expect(response).toMatchObject({ status: 409, body: { error: 'schema-too-new' } });
  });

  it('hands any other test failure to the error handler', async () => {
    test.mockRejectedValue(new Error('boom'));

    expect((await send('POST', '/database/test', request)).status).toBe(500);
  });

  it('never echoes the password, not even in a validation error', async () => {
    const response: HttpResponse = await send('POST', '/database/test', {
      ...request,
      port: 'not a port',
    });

    expect(response.status).toBe(400);
    expect(response.text).not.toContain(PASSWORD);
  });
});

describe('PUT /database', () => {
  it.each([
    ['access-required', null],
    ['role-not-sufficient', 'viewer'],
    ['role-not-sufficient', 'editor'],
  ] as const)(
    'answers 403 %s when the role became %s before the save',
    async (error: string, role: Access['role']) => {
      let tested: boolean = false;
      test.mockImplementation(async (): Promise<DatabaseConnectionTestResponse> => {
        tested = true;
        return { ok: true, schema: 'malva', error: null };
      });
      // Only the answer after the test may count: the test can take seconds.
      resolveAccess.mockImplementation(async (): Promise<Access> => {
        return { role: tested ? role : 'owner', accessRequested: false };
      });

      const response: HttpResponse = await send('PUT', '/database', request);

      expect(response).toMatchObject({ status: 403, body: { error } });
      expect(resolveAccess).toHaveBeenLastCalledWith(USER);
      expect(databaseConnection.save).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
      expect(isReconfiguring()).toBe(false);
    },
  );

  it('saves nothing when the role cannot be looked up again', async () => {
    resolveAccess.mockRejectedValue(new Error('app db down'));

    expect((await send('PUT', '/database', request)).status).toBe(500);
    expect(databaseConnection.save).not.toHaveBeenCalled();
    expect(isReconfiguring()).toBe(false);
  });

  it('tests, saves the password encrypted and drops the old pool', async () => {
    const response: HttpResponse = await send('PUT', '/database', request);

    expect(response.status).toBe(204);
    expect(response.text).toBe('');
    const write: DatabaseConnectionWrite | undefined = databaseConnection.save.mock.calls[0]?.[0];
    expect(write?.savedBy).toBe(USER);
    expect(write?.settings).toEqual({
      host: 'User-DB',
      port: 5432,
      name: 'alice',
      user: 'alice',
    });
    expect(write?.password.ciphertext.toString('utf8')).not.toContain(PASSWORD);
    expect(write === undefined ? null : crypto.decrypt(write.password)).toBe(PASSWORD);
    expect(invalidate).toHaveBeenCalledOnce();
  });

  it('keeps the stored password when none is sent', async () => {
    storePassword();
    expect((await send('PUT', '/database', withoutPassword)).status).toBe(204);

    const write: DatabaseConnectionWrite | undefined = databaseConnection.save.mock.calls[0]?.[0];
    expect(write === undefined ? null : crypto.decrypt(write.password)).toBe(STORED_PASSWORD);
  });

  it('requires the password the first time', async () => {
    const response: HttpResponse = await send('PUT', '/database', withoutPassword);

    expect(response).toMatchObject({
      status: 400,
      body: { error: 'Invalid request', details: { fieldErrors: { password: ['Required'] } } },
    });
    expect(test).not.toHaveBeenCalled();
    expect(databaseConnection.save).not.toHaveBeenCalled();
  });

  it('refuses a host off the allowlist without testing or saving', async () => {
    const response: HttpResponse = await send('PUT', '/database', {
      ...request,
      host: 'evil-db',
    });

    expect(response).toMatchObject({ status: 400, body: { error: 'host-not-allowed' } });
    expect(test).not.toHaveBeenCalled();
    expect(databaseConnection.save).not.toHaveBeenCalled();
  });

  it('answers a failing test with 400 and the test result, without saving', async () => {
    test.mockResolvedValue({ ok: false, schema: null, error: 'Access denied' });

    const response: HttpResponse = await send('PUT', '/database', request);

    expect(response).toMatchObject({
      status: 400,
      body: { ok: false, schema: null, error: 'Access denied' },
    });
    expect(response.text).not.toContain(PASSWORD);
    expect(databaseConnection.save).not.toHaveBeenCalled();
  });

  it('refuses a database holding other tables with 400 and the test result', async () => {
    test.mockResolvedValue({ ok: true, schema: 'other', error: null });

    const response: HttpResponse = await send('PUT', '/database', request);

    expect(response).toMatchObject({
      status: 400,
      body: { ok: true, schema: 'other', error: null },
    });
    expect(databaseConnection.save).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('saves an empty database, where Malva creates its tables on first use', async () => {
    test.mockResolvedValue({ ok: true, schema: 'empty', error: null });

    expect((await send('PUT', '/database', request)).status).toBe(204);
    expect(databaseConnection.save).toHaveBeenCalledOnce();
    expect(invalidate).toHaveBeenCalledOnce();
  });

  it('answers 409 schema-too-new for a newer Malva schema, without saving', async () => {
    test.mockRejectedValue(new SchemaTooNewError(2, 1));

    const response: HttpResponse = await send('PUT', '/database', request);

    expect(response).toMatchObject({ status: 409, body: { error: 'schema-too-new' } });
    expect(databaseConnection.save).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(isReconfiguring()).toBe(false);
  });

  it('answers 409 busy while other work runs', async () => {
    markBusy();

    const response: HttpResponse = await send('PUT', '/database', request);

    expect(response).toMatchObject({ status: 409, body: { error: 'busy' } });
    expect(databaseConnection.save).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('refuses other work while the settings are tested and saved', async () => {
    let workRefused: unknown = null;
    test.mockImplementation(async () => {
      workRefused = ((): unknown => {
        try {
          markBusy();
          return null;
        } catch (error: unknown) {
          return error;
        }
      })();
      return { ok: true, schema: 'malva', error: null };
    });

    const response: HttpResponse = await send('PUT', '/database', request);

    expect(response.status).toBe(204);
    expect(workRefused).toBeInstanceOf(BusyError);
    expect(isReconfiguring()).toBe(false);
  });

  it('answers 409 busy to a second save while the first one runs', async () => {
    let release: () => void = (): void => undefined;
    test.mockImplementationOnce(
      () =>
        new Promise<DatabaseConnectionTestResponse>((resolve) => {
          release = () => resolve({ ok: true, schema: 'malva', error: null });
        }),
    );

    const first: Promise<HttpResponse> = send('PUT', '/database', request);
    await vi.waitFor(() => expect(test).toHaveBeenCalledTimes(1));
    const second: HttpResponse = await send('PUT', '/database', request);
    release();

    expect(second).toMatchObject({ status: 409, body: { error: 'busy' } });
    expect((await first).status).toBe(204);
    expect(databaseConnection.save).toHaveBeenCalledTimes(1);
  });

  it('ends the reconfiguration when saving fails', async () => {
    databaseConnection.save.mockRejectedValueOnce(new Error('app db down'));

    expect((await send('PUT', '/database', request)).status).toBe(500);
    expect(isReconfiguring()).toBe(false);
  });
});

describe('/database with the demo data', () => {
  it('keeps answering GET', async () => {
    storePassword();

    const response: HttpResponse = await send('GET', '/demo/database');

    expect(response).toMatchObject({ status: 200, body: { database: { passwordSet: true } } });
  });

  it('answers 409 demo-mode to a test and connects nowhere', async () => {
    const response: HttpResponse = await send('POST', '/demo/database/test', request);

    expect(response).toEqual({
      status: 409,
      body: { error: 'demo-mode' },
      text: expect.any(String),
    });
    expect(test).not.toHaveBeenCalled();
  });

  it('answers 409 demo-mode to a save and saves nothing', async () => {
    const response: HttpResponse = await send('PUT', '/demo/database', request);

    expect(response).toEqual({
      status: 409,
      body: { error: 'demo-mode' },
      text: expect.any(String),
    });
    expect(test).not.toHaveBeenCalled();
    expect(databaseConnection.save).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe('/database with the local database', () => {
  it('keeps answering GET', async () => {
    const response: HttpResponse = await send('GET', '/local/database');

    expect(response).toMatchObject({ status: 200, body: { database: null } });
  });

  it('answers 409 local-mode to a test and connects nowhere', async () => {
    const response: HttpResponse = await send('POST', '/local/database/test', request);

    expect(response).toMatchObject({ status: 409, body: { error: 'local-mode' } });
    expect(test).not.toHaveBeenCalled();
  });

  it('answers 409 local-mode to a save and saves nothing', async () => {
    const response: HttpResponse = await send('PUT', '/local/database', request);

    expect(response).toMatchObject({ status: 409, body: { error: 'local-mode' } });
    expect(test).not.toHaveBeenCalled();
    expect(databaseConnection.save).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });
});
