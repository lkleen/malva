import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Access } from '../middleware/access';
import type { Db } from '../db/database';
import { createTestAppDb } from '../db/test-db';
import { PostgresAppUserRepository } from '../repositories/app-user';
import { createAccessRequestRouter } from './access-request';
import { createUsersRouter } from './users';

interface HttpResponse {
  status: number;
  body: unknown;
}

let appDb: Db;
let appUsers: PostgresAppUserRepository;
let server: ReturnType<Express['listen']>;
let baseUrl: string;
/** The signed-in user's access; the user is always `asker`. */
let access: Access;

async function send(method: string, path: string, body?: unknown): Promise<HttpResponse> {
  const response: globalThis.Response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text: string = await response.text();
  return { status: response.status, body: text.length > 0 ? JSON.parse(text) : null };
}

async function addUser(username: string, role: 'owner' | 'editor' | 'viewer'): Promise<void> {
  await appUsers.requestAccess(username);
  await appUsers.setRole(username, role);
}

beforeAll(async () => {
  appDb = await createTestAppDb();
  appUsers = new PostgresAppUserRepository(appDb);
  const app: Express = express();
  app.use(express.json());
  // Stands in for the auth and access middleware; who may come here is tested in `app.spec.ts`.
  app.use((_req: Request, res: Response, next: NextFunction): void => {
    res.locals['user'] = 'asker';
    res.locals['access'] = access;
    next();
  });
  for (const dataSource of ['postgres', 'local', 'demo'] as const) {
    app.use(`/${dataSource}/users`, createUsersRouter({ appUsers, dataSource }));
    app.use(`/${dataSource}/access-request`, createAccessRequestRouter({ appUsers, dataSource }));
  }
  // eslint-disable-next-line @typescript-eslint/max-params, @typescript-eslint/no-unused-vars
  app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    res.status(500).json({ error: 'Internal Server Error' });
  });
  await new Promise<void>((resolve: () => void): void => {
    server = app.listen(0, resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Test server has no port');
  baseUrl = `http://localhost:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve: () => void) => server.close(() => resolve()));
  await appDb.close();
});

beforeEach(async () => {
  access = { role: null, accessRequested: false };
  await appDb.execute('DELETE FROM app_users');
});

describe('/users', () => {
  it('lists open requests first, then the users', async () => {
    await addUser('anna', 'owner');
    await appUsers.requestAccess('zoe');

    expect(await send('GET', '/postgres/users')).toEqual({
      status: 200,
      body: [
        { username: 'zoe', role: null, requestedAt: expect.any(String) },
        { username: 'anna', role: 'owner', requestedAt: expect.any(String) },
      ],
    });
  });

  it.each(['alice+malva@example.com', 'ACME/alice', '100%/ä b', 'a?b#c'])(
    'grants and removes the role of %s',
    async (username: string) => {
      await appUsers.requestAccess(username);
      const path: string = `/postgres/users/${encodeURIComponent(username)}`;

      expect(await send('PUT', path, { role: 'editor' })).toEqual({ status: 204, body: null });
      expect((await appUsers.find(username))?.role).toBe('editor');

      expect((await send('DELETE', path)).status).toBe(204);
      expect(await appUsers.find(username)).toBeNull();
    },
  );

  it('answers 404 unknown-user, and creates nobody', async () => {
    const expected: HttpResponse = { status: 404, body: { error: 'unknown-user' } };

    expect(await send('PUT', '/postgres/users/ghost', { role: 'viewer' })).toEqual(expected);
    expect(await send('DELETE', '/postgres/users/ghost')).toEqual(expected);
    expect(await appUsers.list()).toEqual([]);
  });

  it('answers 409 last-owner and keeps the owner', async () => {
    await addUser('anna', 'owner');
    const expected: HttpResponse = { status: 409, body: { error: 'last-owner' } };

    expect(await send('PUT', '/postgres/users/anna', { role: 'viewer' })).toEqual(expected);
    expect(await send('DELETE', '/postgres/users/anna')).toEqual(expected);
    expect((await appUsers.find('anna'))?.role).toBe('owner');
  });

  it.each([[{}], [{ role: 'admin' }], [{ role: null }], [{ role: 'viewer', extra: 1 }]])(
    'refuses the body %j',
    async (body: object) => {
      await addUser('bob', 'editor');

      expect((await send('PUT', '/postgres/users/bob', body)).status).toBe(400);
      expect((await appUsers.find('bob'))?.role).toBe('editor');
    },
  );

  it('hands an unexpected error to the error handler', async () => {
    vi.spyOn(appUsers, 'setRole').mockRejectedValue(new Error('app db down'));

    expect((await send('PUT', '/postgres/users/bob', { role: 'viewer' })).status).toBe(500);
  });

  it.each([
    ['local', 'local-mode'],
    ['demo', 'demo-mode'],
  ])('answers 409 to everything with %s data', async (dataSource: string, error: string) => {
    const expected: HttpResponse = { status: 409, body: { error } };

    expect(await send('GET', `/${dataSource}/users`)).toEqual(expected);
    expect(await send('PUT', `/${dataSource}/users/a`, { role: 'viewer' })).toEqual(expected);
    expect(await send('DELETE', `/${dataSource}/users/a`)).toEqual(expected);
  });
});

describe('POST /access-request', () => {
  it('records the request once', async () => {
    expect(await send('POST', '/postgres/access-request')).toEqual({ status: 204, body: null });
    const first = await appUsers.find('asker');
    expect((await send('POST', '/postgres/access-request')).status).toBe(204);

    expect(first).toMatchObject({ role: null, requestedAt: expect.any(String) });
    expect(await appUsers.list()).toEqual([first]);
  });

  it('changes nothing for a user with a role', async () => {
    access = { role: 'owner', accessRequested: false };

    expect((await send('POST', '/postgres/access-request')).status).toBe(204);
    expect(await appUsers.list()).toEqual([]);
  });

  it.each([
    ['local', 'local-mode'],
    ['demo', 'demo-mode'],
  ])('answers 409 with %s data', async (dataSource: string, error: string) => {
    expect(await send('POST', `/${dataSource}/access-request`)).toEqual({
      status: 409,
      body: { error },
    });
    expect(await appUsers.list()).toEqual([]);
  });
});
