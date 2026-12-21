import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { Me } from '@malva/shared/contracts/user';

import type { UserDatabases } from '../db/user-databases';
import { createMeRouter } from './me';

const databaseStatus: Mock<UserDatabases['databaseStatus']> = vi.fn();
let server: ReturnType<Express['listen']>;
let baseUrl: string;

beforeAll(
  () =>
    new Promise<void>((resolve: () => void) => {
      const app: Express = express();
      // Stands in for `auth`, which sets `res.locals.user`.
      app.use((req: Request, res: Response, next: NextFunction): void => {
        res.locals['user'] = String(req.headers['x-test-user']);
        next();
      });
      app.use(
        '/me',
        createMeRouter({
          databases: { databaseStatus },
          dataSource: 'demo',
        }),
      );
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

describe('GET /me', () => {
  it.each([['configured'], ['unconfigured']] as const)(
    'returns the user, database %s and the data source',
    async (status) => {
      databaseStatus.mockResolvedValue(status);

      const response: globalThis.Response = await fetch(`${baseUrl}/me`, {
        headers: { 'x-test-user': 'alice' },
      });

      const expected: Me = { user: 'alice', database: status, dataSource: 'demo' };
      expect(await response.json()).toEqual(expected);
      expect(databaseStatus).toHaveBeenLastCalledWith('alice');
    },
  );
});
