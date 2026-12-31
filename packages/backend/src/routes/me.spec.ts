import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { Me } from '@malva/shared/contracts/user';

import type { FinanceDatabase } from '../db/finance-database';
import type { Access } from '../middleware/access';
import { createMeRouter } from './me';

const databaseStatus: Mock<FinanceDatabase['status']> = vi.fn();
let access: Access;
let server: ReturnType<Express['listen']>;
let baseUrl: string;

beforeAll(
  () =>
    new Promise<void>((resolve: () => void) => {
      const app: Express = express();
      // Stands in for the auth and access middleware.
      app.use((req: Request, res: Response, next: NextFunction): void => {
        res.locals['user'] = String(req.headers['x-test-user']);
        res.locals['access'] = access;
        next();
      });
      app.use(
        '/me',
        createMeRouter({
          financeDatabase: { status: databaseStatus },
          dataSource: 'demo',
        }),
      );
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

describe('GET /me', () => {
  it.each([
    ['configured', { role: 'editor', accessRequested: false }],
    ['unconfigured', { role: 'owner', accessRequested: false }],
    ['configured', { role: null, accessRequested: true }],
    ['configured', { role: null, accessRequested: false }],
  ] as const)(
    'returns the user, database %s, the access %j and the data source',
    async (status: Me['database'], userAccess: Access) => {
      databaseStatus.mockResolvedValue(status);
      access = userAccess;

      const response: globalThis.Response = await fetch(`${baseUrl}/me`, {
        headers: { 'x-test-user': 'alice' },
      });

      const expected: Me = { user: 'alice', ...userAccess, database: status, dataSource: 'demo' };
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(expected);
    },
  );
});
