import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BankConnection,
  BankConnectionSetupCompleteRequest,
  BankConnectionSetupState,
  BankConnectionSetupStartRequest,
  ConnectionSyncState,
  SyncMessage,
  SyncRun,
} from '@malva/shared/contracts/bank-connections';
import type { Role } from '@malva/shared/contracts/user';
import { ConnectionService } from '../bank-connections/connection-service';
import { SetupService } from '../bank-connections/setup-service';
import { SyncLog } from '../bank-connections/sync-log';
import { SyncService } from '../bank-connections/sync-service';
import { runWithUserContext } from '../db/database';
import { FintsError } from '../fints/fints-session';
import {
  createHarness,
  bankScript,
  CHECKING_KEY,
  gate,
  seedConnection,
  USER,
  VISA_KEY,
} from '../bank-connections/testing/fixtures';
import type { Harness } from '../bank-connections/testing/fixtures';
import { createBankConnectionsRouter } from './bank-connections';
import type { BankConnectionsRouterDeps } from './bank-connections';

interface HttpResponse {
  status: number;
  body: unknown;
}

/** A PIN no id or amount in a response can match by accident. */
const SECRET_PIN = 'sekret-pin-4711';
const SECRET_TAN = 'sekret-tan-081507';

const START: BankConnectionSetupStartRequest = {
  bank_code: '12030000',
  bank_name: 'Testbank',
  server_url: 'https://fints.example.com/fints',
  login_name: 'alice',
  customer_id: null,
  pin: SECRET_PIN,
};

const COMPLETE: BankConnectionSetupCompleteRequest = {
  links: [
    { key: CHECKING_KEY, target: { kind: 'new', label: 'Giro', type: 'checking' } },
    { key: VISA_KEY, target: { kind: 'new', label: 'Visa', type: null } },
  ],
  sync_interval: 'daily',
  store_pin: true,
  first_sync: 'all',
};

let harness: Harness;
let server: ReturnType<Express['listen']>;
let baseUrl: string;
/** The text of every response of the current test. */
let transcript: string[];

function serve(deps: BankConnectionsRouterDeps, role: Role = 'owner'): Promise<void> {
  return new Promise<void>((resolve: () => void): void => {
    const app: Express = express();
    app.use(express.json());
    // Like the finance-db middleware: every request runs in the user's context.
    app.use((_req: Request, res: Response, next: NextFunction): void => {
      // Stands in for the access middleware; the roles are tested in `app.spec.ts`.
      res.locals['access'] = { role, accessRequested: false };
      runWithUserContext({ user: USER, database: harness.db }, next);
    });
    app.use('/bank-connections', createBankConnectionsRouter(deps));
    // eslint-disable-next-line @typescript-eslint/max-params, @typescript-eslint/no-unused-vars
    app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
      res.status(500).json({ error: 'Internal Server Error' });
    });
    server = app.listen(0, (): void => {
      const address = server.address();
      if (address === null || typeof address === 'string') throw new Error('No port');
      baseUrl = `http://localhost:${address.port}`;
      resolve();
    });
  });
}

function depsOf(h: Harness): BankConnectionsRouterDeps {
  return {
    dataSource: 'local',
    bankConnections: h.bankConnections,
    syncRuns: h.syncRuns,
    setup: h.setup,
    connections: h.connections,
    sync: h.sync,
  };
}

async function call(method: string, path: string, body?: unknown): Promise<HttpResponse> {
  const response: globalThis.Response = await fetch(`${baseUrl}/bank-connections${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text: string = await response.text();
  transcript.push(text);
  return { status: response.status, body: text.length > 0 ? JSON.parse(text) : null };
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const value: T = await read();
    if (done(value)) return value;
    await new Promise<void>((resolve: () => void): void => {
      setTimeout(resolve, 20);
    });
  }
  throw new Error('The condition was not met in time');
}

async function setupState(): Promise<BankConnectionSetupState> {
  return (await call('GET', '/setup')).body as BankConnectionSetupState;
}

function stepOf(
  step: BankConnectionSetupState['step'],
): (state: BankConnectionSetupState) => boolean {
  return (state: BankConnectionSetupState): boolean => state.step === step;
}

async function closeServer(): Promise<void> {
  await new Promise<void>((resolve: () => void): void => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

beforeEach(async () => {
  transcript = [];
  harness = await createHarness(bankScript());
  await serve(depsOf(harness));
});

afterEach(closeServer);

describe('setup', () => {
  it('runs through all steps and starts the first sync', async () => {
    const started: HttpResponse = await call('POST', '/setup', START);
    expect(started.status).toBe(200);
    expect(started.body).toEqual({ step: 'connecting' });

    const methods: BankConnectionSetupState = await until(setupState, stepOf('tan-method'));
    expect(methods.step === 'tan-method' && methods.tan_methods.map((m) => m.id)).toEqual([
      '902',
      '921',
      '910',
    ]);

    const chosen: HttpResponse = await call('POST', '/setup/tan-method', {
      tan_method: '902',
      tan_medium: null,
    });
    expect(chosen.status).toBe(200);
    const accounts: BankConnectionSetupState = await until(setupState, stepOf('accounts'));
    expect(accounts.step === 'accounts' && accounts.accounts.map((a) => a.key)).toContain(
      CHECKING_KEY,
    );

    const completed: HttpResponse = await call('POST', '/setup/complete', COMPLETE);
    expect(completed.status).toBe(201);
    const connectionId: number = (completed.body as { connection_id: number }).connection_id;
    expect((await call('GET', '/setup')).status).toBe(404);

    const list: HttpResponse = await call('GET', '');
    const connections: BankConnection[] = list.body as BankConnection[];
    expect(connections).toHaveLength(1);
    expect(connections[0]).toMatchObject({
      id: connectionId,
      bank_name: 'Testbank',
      has_pin: true,
      sync_interval: 'daily',
    });

    await until(
      async () => (await call('GET', `/${connectionId}/runs`)).body as SyncRun[],
      (runs: SyncRun[]): boolean => runs[0]?.status === 'ok',
    );
    const runs: SyncRun[] = (await call('GET', `/${connectionId}/runs`)).body as SyncRun[];
    expect(runs[0]).toMatchObject({ trigger: 'setup', status: 'ok', new_count: 2 });

    // The PIN reached the bank dialog, but no response or log line of the routes.
    expect(harness.bank.calls.logins[0]?.pin).toBe(SECRET_PIN);
    expect(transcript.join('\n')).not.toContain(SECRET_PIN);
  });

  it('asks for a TAN and takes the answer', async () => {
    await closeServer();
    harness = await createHarness(
      bankScript({
        tans: {
          synchronize: {
            challenge: { kind: 'tan', message: 'Enter the TAN', image: null, pollDelayMs: null },
          },
        },
      }),
    );
    await serve(depsOf(harness));
    await call('POST', '/setup', START);
    await until(setupState, stepOf('tan-method'));
    await call('POST', '/setup/tan-method', { tan_method: '902', tan_medium: null });
    const asked: BankConnectionSetupState = await until(setupState, stepOf('tan'));
    expect(asked).toEqual({
      step: 'tan',
      challenge: { kind: 'tan', message: 'Enter the TAN', image: null },
    });
    expect((await call('POST', '/setup/tan', {})).status).toBe(409);
    expect((await call('POST', '/setup/tan', { tan: SECRET_TAN })).status).toBe(200);
    await until(setupState, stepOf('accounts'));
    expect(harness.bank.calls.tans).toEqual([SECRET_TAN]);
    expect(transcript.join('\n')).not.toContain(SECRET_TAN);
  });

  it('cancels, idempotently', async () => {
    await call('POST', '/setup', START);
    await until(setupState, stepOf('tan-method'));
    expect((await call('DELETE', '/setup')).status).toBe(204);
    expect((await call('DELETE', '/setup')).status).toBe(204);
    expect((await call('GET', '/setup')).status).toBe(404);
  });

  it('answers wrong-step for a step out of order', async () => {
    await call('POST', '/setup', START);
    await until(setupState, stepOf('tan-method'));
    const response: HttpResponse = await call('POST', '/setup/complete', COMPLETE);
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'wrong-step' });
  });

  it('maps a failed dialog to the failed state with its code', async () => {
    await closeServer();
    harness = await createHarness(bankScript({ failures: { synchronize: 'bank-unreachable' } }));
    await serve(depsOf(harness));
    await call('POST', '/setup', START);
    expect(await until(setupState, stepOf('failed'))).toEqual({
      step: 'failed',
      error: 'bank-unreachable',
      trace_id: null,
    });
  });

  it('answers 503 when this build cannot talk FinTS', async () => {
    await closeServer();
    await serve({
      ...depsOf(harness),
      setup: Object.create(harness.setup, {
        start: {
          value: (): never => {
            throw new FintsError('fints-unavailable', 'no product ID');
          },
        },
      }) as SetupService,
    });
    const response: HttpResponse = await call('POST', '/setup', START);
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: 'fints-unavailable' });
  });

  it.each([
    ['a short BLZ', { ...START, bank_code: '1203' }],
    ['an http server URL', { ...START, server_url: 'http://fints.example.com/' }],
    ['an empty login', { ...START, login_name: '' }],
    ['an empty PIN', { ...START, pin: '' }],
    ['an unknown key', { ...START, extra: true }],
    ['no body', {}],
  ])(
    'answers 400 invalid for %s, without echoing the PIN',
    async (_case: string, body: unknown) => {
      const response: HttpResponse = await call('POST', '/setup', body);
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: 'invalid' });
      expect(transcript.join('\n')).not.toContain(SECRET_PIN);
    },
  );

  it.each([
    ['/setup/tan-method', { tan_method: '', tan_medium: null }],
    ['/setup/tan', { tan: '' }],
    ['/setup/complete', { ...COMPLETE, sync_interval: 'hourly' }],
    ['/setup/complete', { ...COMPLETE, links: [{ key: 'a', target: { kind: 'merge' } }] }],
  ])('answers 400 invalid for a bad body of %s', async (path: string, body: unknown) => {
    const response: HttpResponse = await call('POST', path, body);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'invalid' });
  });
});

describe('one connection', () => {
  it('manages settings, PIN, links, TAN methods and removal', async () => {
    const { connectionId, checkingId } = await seedConnection(harness, { pin: true });
    const base = `/${connectionId}`;

    const methods: HttpResponse = await call('GET', `${base}/tan-methods`);
    expect(methods.status).toBe(200);
    expect((methods.body as { id: string }[]).map((m) => m.id)).toContain('921');

    const settings = { sync_interval: 'off', tan_method: '902', tan_medium: null };
    const updated: HttpResponse = await call('PUT', `${base}/settings`, {
      expected: settings,
      next: { ...settings, sync_interval: 'daily' },
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ id: connectionId, sync_interval: 'daily' });
    const stale: HttpResponse = await call('PUT', `${base}/settings`, {
      expected: settings,
      next: { ...settings, sync_interval: 'weekly' },
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toEqual({ error: 'conflict' });
    const chipTan: HttpResponse = await call('PUT', `${base}/settings`, {
      expected: { ...settings, sync_interval: 'daily' },
      next: { sync_interval: 'daily', tan_method: '910', tan_medium: null },
    });
    expect(chipTan.status).toBe(422);
    expect(chipTan.body).toEqual({ error: 'unsupported-tan-method' });

    expect((await call('DELETE', `${base}/pin`)).status).toBe(204);
    const withoutPin: BankConnection[] = (await call('GET', '')).body as BankConnection[];
    expect(withoutPin[0]).toMatchObject({ has_pin: false, sync_interval: 'off' });
    expect((await call('PUT', `${base}/pin`, { pin: SECRET_PIN })).status).toBe(204);
    expect(((await call('GET', '')).body as BankConnection[])[0]?.has_pin).toBe(true);

    const proposals: HttpResponse = await call('GET', `${base}/accounts`);
    expect(proposals.status).toBe(200);
    expect(proposals.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: CHECKING_KEY, account_id: checkingId }),
      ]),
    );
    expect(
      (
        await call('PUT', `${base}/accounts`, {
          links: [{ key: CHECKING_KEY, target: { kind: 'existing', account_id: checkingId } }],
        })
      ).status,
    ).toBe(204);

    expect((await call('DELETE', base)).status).toBe(204);
    expect((await call('GET', '')).body as BankConnection[]).toHaveLength(0);
    expect((await call('DELETE', base)).status).toBe(404);
    expect(transcript.join('\n')).not.toContain(SECRET_PIN);
  });

  it('answers 404 for an unknown connection and 400 for a bad id', async () => {
    for (const path of ['/999/tan-methods', '/999/accounts', '/999/runs', '/999/sync']) {
      const response: HttpResponse = await call('GET', path);
      expect(response.status, path).toBe(404);
      expect(response.body).toEqual({ error: 'not-found' });
    }
    expect((await call('GET', '/abc/accounts')).status).toBe(400);
    expect((await call('GET', '/0/accounts')).status).toBe(400);
  });

  it.each([
    ['PUT', '/pin', { pin: '' }],
    ['PUT', '/pin', { pin: SECRET_PIN, extra: 1 }],
    ['PUT', '/settings', { next: { sync_interval: 'off', tan_method: '902', tan_medium: null } }],
    ['PUT', '/accounts', { links: 'all' }],
    ['POST', '/sync', { pin: '' }],
    ['POST', '/sync/tan', { tan: '' }],
  ])(
    'answers 400 invalid for %s %s with a bad body',
    async (method: string, path: string, body: unknown) => {
      const { connectionId } = await seedConnection(harness);
      const response: HttpResponse = await call(method, `/${connectionId}${path}`, body);
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: 'invalid' });
      expect(transcript.join('\n')).not.toContain(SECRET_PIN);
    },
  );
});

describe('sync now', () => {
  it('starts a run, refuses a second one with busy and lists the run', async () => {
    await closeServer();
    const held = gate();
    harness = await createHarness(bankScript({ gates: { getStatements: held.promise } }));
    await serve(depsOf(harness));
    const { connectionId } = await seedConnection(harness);

    const started: HttpResponse = await call('POST', `/${connectionId}/sync`, {});
    expect(started.status).toBe(202);
    const runId: number = (started.body as { run_id: number }).run_id;

    const running: HttpResponse = await call('GET', `/${connectionId}/sync`);
    expect(running.body).toMatchObject({ running: true, run_id: runId, challenge: null });
    const second: HttpResponse = await call('POST', `/${connectionId}/sync`, {});
    expect(second.status).toBe(409);
    expect(second.body).toEqual({ error: 'busy' });
    expect((await call('POST', `/${connectionId}/sync/tan`, {})).status).toBe(409);

    held.open();
    const finished: ConnectionSyncState = await until(
      async () => (await call('GET', `/${connectionId}/sync`)).body as ConnectionSyncState,
      (state: ConnectionSyncState): boolean => !state.running,
    );
    expect(finished.run_id).toBe(runId);
    expect(finished.messages.at(-1)).toMatchObject({ kind: 'done', new_count: 2 });
    const runs: SyncRun[] = (await call('GET', `/${connectionId}/runs`)).body as SyncRun[];
    expect(runs[0]).toMatchObject({ id: runId, trigger: 'manual', status: 'ok' });
  });

  it('refuses a viewer the state with the bank messages', async () => {
    const { connectionId } = await seedConnection(harness);
    await closeServer();
    await serve(depsOf(harness), 'viewer');

    const state: HttpResponse = await call('GET', `/${connectionId}/sync`);
    expect(state.status).toBe(403);
    expect((await call('POST', `/${connectionId}/sync/tan`, {})).status).toBe(403);
  });

  it('drops the messages of a removed connection', async () => {
    const { connectionId } = await seedConnection(harness);
    await call('POST', `/${connectionId}/sync`, {});
    const finished: ConnectionSyncState = await until(
      async () => (await call('GET', `/${connectionId}/sync`)).body as ConnectionSyncState,
      (state: ConnectionSyncState): boolean => !state.running,
    );
    const messages: readonly SyncMessage[] = finished.messages;
    expect(messages.length).toBeGreaterThan(0);

    const clear = vi.spyOn(SyncLog.prototype, 'clear');
    expect((await call('DELETE', `/${connectionId}`)).status).toBe(204);

    expect(clear).toHaveBeenCalledWith(connectionId);
    expect((await call('GET', `/${connectionId}/sync`)).status).toBe(404);
  });

  it('answers pin-required without a stored PIN, then takes the PIN in the body', async () => {
    const { connectionId } = await seedConnection(harness, { pin: false });
    const refused: HttpResponse = await call('POST', `/${connectionId}/sync`, {});
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({ error: 'pin-required' });
    const started: HttpResponse = await call('POST', `/${connectionId}/sync`, { pin: SECRET_PIN });
    expect(started.status).toBe(202);
    await until(
      async () => (await call('GET', `/${connectionId}/sync`)).body as ConnectionSyncState,
      (state: ConnectionSyncState): boolean => !state.running,
    );
    expect(transcript.join('\n')).not.toContain(SECRET_PIN);
  });
});

describe('demo mode', () => {
  it('lists nothing but refuses every other route with demo-mode', async () => {
    await closeServer();
    const sync: SyncService = new SyncService({
      dataSource: 'demo',
      sessions: harness.bank.factory,
      registry: harness.registry,
      crypto: harness.crypto,
      bankConnections: harness.bankConnections,
      syncRuns: harness.syncRuns,
      now: (): Date => new Date(),
    });
    await serve({
      dataSource: 'demo',
      bankConnections: harness.bankConnections,
      syncRuns: harness.syncRuns,
      setup: new SetupService({
        dataSource: 'demo',
        sessions: harness.bank.factory,
        registry: harness.registry,
        crypto: harness.crypto,
        accounts: harness.accounts,
        bankConnections: harness.bankConnections,
        sync,
      }),
      connections: new ConnectionService({
        dataSource: 'demo',
        crypto: harness.crypto,
        accounts: harness.accounts,
        bankConnections: harness.bankConnections,
        sync,
      }),
      sync,
    });
    expect((await call('GET', '')).status).toBe(200);
    const refused: [string, string, unknown][] = [
      ['POST', '/setup', START],
      ['GET', '/setup', undefined],
      ['DELETE', '/setup', undefined],
      ['GET', '/1/tan-methods', undefined],
      ['PUT', '/1/pin', { pin: SECRET_PIN }],
      ['POST', '/1/sync', {}],
      ['GET', '/1/sync', undefined],
      ['GET', '/1/runs', undefined],
      ['DELETE', '/1', undefined],
    ];
    for (const [method, path, body] of refused) {
      const response: HttpResponse = await call(method, path, body);
      expect(response.status, `${method} ${path}`).toBe(409);
      expect(response.body).toEqual({ error: 'demo-mode' });
    }
  });
});

describe('unexpected errors', () => {
  it('hands them to the error handler without a body', async () => {
    await closeServer();
    await serve({
      ...depsOf(harness),
      bankConnections: Object.create(harness.bankConnections, {
        list: {
          value: (): never => {
            throw new Error('boom');
          },
        },
      }) as BankConnectionsRouterDeps['bankConnections'],
    });
    const response: HttpResponse = await call('GET', '');
    expect(response.status).toBe(500);
  });
});
