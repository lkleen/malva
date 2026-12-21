import type { AddressInfo } from 'node:net';
import type { Mock } from 'vitest';
import express, { Express } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { AccountRepository } from '../repositories/account';
import { createAccountsRouter } from './accounts';

const listAccounts: Mock<AccountRepository['list']> = vi.fn<AccountRepository['list']>();
const updateType: Mock<AccountRepository['updateType']> = vi.fn<AccountRepository['updateType']>();
const accounts: AccountRepository = { list: listAccounts, updateType };

let server: ReturnType<Express['listen']>;
let baseUrl: string;

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      const app: Express = express();
      app.use(express.json());
      app.use('/accounts', createAccountsRouter({ accounts }));
      /* eslint-disable @typescript-eslint/no-unused-vars,@typescript-eslint/max-params */
      app.use(
        (
          _err: Error,
          _req: express.Request,
          res: express.Response,
          _next: express.NextFunction,
        ): void => {
          res.status(500).json({ error: 'Internal Server Error' });
        },
      );
      /* eslint-enable @typescript-eslint/no-unused-vars,@typescript-eslint/max-params */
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
    new Promise<void>((resolve) => {
      server.close(() => resolve());
    }),
);

describe('accounts router GET /', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 200 with the accounts', async () => {
    const rows: AccountRow[] = [
      {
        id: 1,
        holder_name: 'Alice',
        label: 'Giro',
        account_number: '1234567890',
        iban: 'DE02120300000000202051',
        bic: 'BYLADEM1001',
        currency: 'EUR',
        balance: 1234.56,
        category: null,
        balance_date: null,
        bank_connection_id: null,
        bank_account_number: null,
        bank_subaccount: null,
        type: null,
      },
    ];
    listAccounts.mockResolvedValueOnce(rows);

    const response: Response = await fetch(`${baseUrl}/accounts`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(rows);
  });

  it('returns 500 when the repository fails', async () => {
    listAccounts.mockRejectedValueOnce(new Error('boom'));

    expect((await fetch(`${baseUrl}/accounts`)).status).toBe(500);
  });
});

describe('accounts router PUT /:id/type', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function put(id: string, body: unknown): Promise<Response> {
    return fetch(`${baseUrl}/accounts/${id}/type`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  it('answers 204 and passes the id and body on', async () => {
    updateType.mockResolvedValueOnce('updated');

    const response: Response = await put('7', { expected: null, next: 'savings' });

    expect(response.status).toBe(204);
    expect(updateType).toHaveBeenCalledWith(7, { expected: null, next: 'savings' });
  });

  it('answers 404 for an unknown account and 409 for a changed type', async () => {
    updateType.mockResolvedValueOnce('not-found').mockResolvedValueOnce('conflict');

    expect((await put('7', { expected: null, next: 'loan' })).status).toBe(404);
    expect((await put('7', { expected: null, next: 'loan' })).status).toBe(409);
  });

  it('answers 400 for an unknown type, a missing field or a bad id', async () => {
    expect((await put('7', { expected: null, next: 'crypto' })).status).toBe(400);
    expect((await put('7', { next: 'loan' })).status).toBe(400);
    expect((await put('x', { expected: null, next: 'loan' })).status).toBe(400);
    expect(updateType).not.toHaveBeenCalled();
  });
});
