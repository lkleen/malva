import express, { Express } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import type { BankConnectionRepository } from '../repositories/bank-connection';
import { createBankConnectionsRouter } from './bank-connections';

const list = vi.fn<BankConnectionRepository['list']>();
const bankConnections: BankConnectionRepository = {
  list,
  get: vi.fn(),
  create: vi.fn(),
  updateSettings: vi.fn(),
  setPin: vi.fn(),
  clearPin: vi.fn(),
  getPin: vi.fn(),
  linkAccount: vi.fn(),
  unlinkAccounts: vi.fn(),
  delete: vi.fn(),
};

let server: ReturnType<Express['listen']>;
let baseUrl: string;

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      const app: Express = express();
      app.use('/bank-connections', createBankConnectionsRouter({ bankConnections }));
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
    new Promise<void>((resolve) => {
      server.close(() => resolve());
    }),
);

describe('bank-connections router GET /', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 200 with the connections', async () => {
    const rows: BankConnection[] = [
      {
        id: 1,
        bank_code: '12030000',
        bank_name: 'Testbank',
        server_url: 'https://fints.example.com/',
        login_name: 'alice',
        customer_id: null,
        tan_method: '902',
        tan_medium: null,
        has_pin: true,
        sync_interval: 'daily',
        paused_reason: null,
        consent_valid_until: '2027-03-01',
        last_sync_at: null,
        last_sync_status: null,
        created_at: '2026-12-19T10:00:00.000Z',
      },
    ];
    list.mockResolvedValueOnce(rows);

    const response: Response = await fetch(`${baseUrl}/bank-connections`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(rows);
  });

  it('returns 500 when the repository fails', async () => {
    list.mockRejectedValueOnce(new Error('boom'));

    expect((await fetch(`${baseUrl}/bank-connections`)).status).toBe(500);
  });
});
