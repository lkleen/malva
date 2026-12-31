import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BankConnection,
  BankConnectionSetupCompleteRequest,
  BankConnectionSetupState,
  ConnectionSyncState,
  SyncRun,
} from '@malva/shared/contracts/bank-connections';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import { runWithUserContext } from '../db/database';
import type { Db } from '../db/database';
import { createTestDb } from '../db/test-db';
import { FintsError } from '../fints/fints-session';
import type { PendingChallenge } from '../fints/fints-session';
import { seedAccount } from '../repositories/testing/seed';
import { BankConnectionServiceError } from './bank-connection-error';
import { SETUP_EXPIRY_MS, SetupService } from './setup-service';
import {
  CHECKING_KEY,
  DEPOT_KEY,
  MALVA_ACCOUNT,
  OTHER_USER,
  PHOTO_TAN,
  PIN,
  PUSH_TAN,
  USER,
  VISA_KEY,
  bankScript,
  createHarness,
  gate,
} from './testing/fixtures';
import type { Harness } from './testing/fixtures';

const START = {
  bank_code: '12030000',
  bank_name: 'Testbank',
  server_url: 'https://fints.example.com/',
  login_name: 'alice',
  customer_id: null,
  pin: PIN,
};

const PHOTO_CHALLENGE: PendingChallenge = {
  kind: 'phototan',
  message: 'Scan the image',
  image: { mimeType: 'image/png', bytes: new Uint8Array([1, 2, 3]) },
  pollDelayMs: null,
};

const DECOUPLED_CHALLENGE: PendingChallenge = {
  kind: 'decoupled',
  message: 'Approve in the app',
  image: null,
  pollDelayMs: 60_000,
};

async function expectCode(action: () => unknown, code: string): Promise<void> {
  let caught: unknown = null;
  try {
    await action();
  } catch (error: unknown) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Error);
  expect((caught as BankConnectionServiceError | FintsError).code).toBe(code);
}

async function waitForStep(
  harness: Harness,
  step: BankConnectionSetupState['step'],
  user: string = USER,
): Promise<BankConnectionSetupState> {
  let state: BankConnectionSetupState = { step: 'connecting' };
  await vi.waitFor(async () => {
    state = await harness.runAs(user, () => harness.setup.state(user));
    expect(state.step).toBe(step);
  });
  return state;
}

/** Start → TAN method step. */
async function atTanMethod(harness: Harness, user: string = USER): Promise<void> {
  const started: BankConnectionSetupState = await harness.runAs(user, () =>
    harness.setup.start(user, START),
  );
  expect(started).toEqual({ step: 'connecting' });
  await waitForStep(harness, 'tan-method', user);
}

/** Start → TAN method → accounts step. */
async function atAccounts(harness: Harness, user: string): Promise<void> {
  await atTanMethod(harness, user);
  await harness.runAs(user, () =>
    harness.setup.chooseTanMethod(user, { tan_method: PHOTO_TAN.id, tan_medium: null }),
  );
  await waitForStep(harness, 'accounts', user);
}

const COMPLETE: Omit<BankConnectionSetupCompleteRequest, 'links'> = {
  sync_interval: 'daily',
  store_pin: true,
  first_sync: 'all',
};

describe('SetupService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs login → TAN method → photoTAN → accounts → complete, then the first sync', async () => {
    const harness: Harness = await createHarness(
      bankScript({ tans: { synchronize: { challenge: PHOTO_CHALLENGE } } }),
    );
    const giroId: number = await seedAccount(harness.db, MALVA_ACCOUNT);

    await atTanMethod(harness);
    const methods: BankConnectionSetupState = await harness.run(() => harness.setup.state(USER));
    expect(methods).toMatchObject({ step: 'tan-method' });
    if (methods.step !== 'tan-method') throw new Error('not at tan-method');
    expect(methods.tan_methods.map((method) => method.id)).toEqual(['902', '921', '910']);

    await harness.run(() =>
      harness.setup.chooseTanMethod(USER, { tan_method: PHOTO_TAN.id, tan_medium: null }),
    );
    const tan: BankConnectionSetupState = await waitForStep(harness, 'tan');
    expect(tan).toEqual({
      step: 'tan',
      challenge: {
        kind: 'phototan',
        message: 'Scan the image',
        image: 'data:image/png;base64,AQID',
      },
    });
    // Another step while the dialog runs is refused.
    await expectCode(
      () =>
        harness.run(() =>
          harness.setup.chooseTanMethod(USER, { tan_method: PHOTO_TAN.id, tan_medium: null }),
        ),
      'busy',
    );

    await harness.run(() => harness.setup.answerTan(USER, { tan: ' 123456 ' }));
    const accounts: BankConnectionSetupState = await waitForStep(harness, 'accounts');
    if (accounts.step !== 'accounts') throw new Error('not at accounts');
    // The Visa card, listed twice by the bank, is proposed once.
    expect(accounts.accounts.map((proposal) => proposal.key)).toEqual([
      CHECKING_KEY,
      VISA_KEY,
      DEPOT_KEY,
    ]);
    expect(accounts.accounts.map((proposal) => proposal.account_id)).toEqual([giroId, null, null]);
    expect(accounts.accounts.map((proposal) => proposal.suggested_type)).toEqual([
      null,
      'credit_card',
      null,
    ]);
    expect(harness.bank.calls.tans).toEqual(['123456']);

    const response = await harness.run(() =>
      harness.setup.complete(USER, {
        ...COMPLETE,
        links: [
          { key: CHECKING_KEY, target: { kind: 'existing', account_id: giroId } },
          { key: VISA_KEY, target: { kind: 'new', label: null, type: 'credit_card' } },
          { key: DEPOT_KEY, target: { kind: 'skip' } },
        ],
      }),
    );
    const connectionId: number = response.connection_id;

    await expectCode(() => harness.run(() => harness.setup.state(USER)), 'no-setup');
    const connection: BankConnection | null = await harness.run(() =>
      harness.bankConnections.get(connectionId),
    );
    expect(connection).toMatchObject({
      bank_code: '12030000',
      login_name: 'alice',
      tan_method: '902',
      has_pin: true,
      sync_interval: 'daily',
    });
    const linked: AccountRow[] = (await harness.run(() => harness.accounts.list())).filter(
      (row) => row.bank_connection_id === connectionId,
    );
    expect(
      linked.map((row) => [row.id === giroId, row.label, row.type, row.bank_account_number]),
    ).toEqual([
      [true, 'Giro', 'checking', '1234567'],
      [false, 'Visa-Karte', 'credit_card', '4871780012345678'],
    ]);

    // The first sync ran with the setup's PIN, from as far back as the bank allows.
    await vi.waitFor(async () => {
      const state: ConnectionSyncState = await harness.run(() =>
        harness.sync.state({ connectionId }),
      );
      expect(state.running).toBe(false);
    });
    const runs: SyncRun[] = await harness.run(() => harness.syncRuns.listRecent(connectionId, 5));
    expect(runs).toMatchObject([{ trigger: 'setup', status: 'ok', new_count: 2 }]);
    expect(harness.requests.map((request) => request.from)).toEqual([null, null]);
    expect(harness.bank.calls.logins.at(-1)?.pin).toBe(PIN);
  });

  it('answers a decoupled challenge without a TAN', async () => {
    const harness: Harness = await createHarness(
      bankScript({ tans: { synchronize: { challenge: DECOUPLED_CHALLENGE } } }),
    );
    await atTanMethod(harness);

    await harness.run(() =>
      harness.setup.chooseTanMethod(USER, { tan_method: PUSH_TAN.id, tan_medium: 'Phone' }),
    );
    expect(await waitForStep(harness, 'tan')).toMatchObject({
      challenge: { kind: 'decoupled', image: null },
    });
    await harness.run(() => harness.setup.answerTan(USER, {}));

    await waitForStep(harness, 'accounts');
    expect(harness.bank.calls.operations.map((call) => call.detail)).toContain('921/Phone');
  });

  it('refuses a TAN method Malva cannot show, unknown or without its medium', async () => {
    const harness: Harness = await createHarness(bankScript());
    await atTanMethod(harness);

    await expectCode(
      () =>
        harness.run(() =>
          harness.setup.chooseTanMethod(USER, { tan_method: '910', tan_medium: null }),
        ),
      'unsupported-tan-method',
    );
    await expectCode(
      () =>
        harness.run(() =>
          harness.setup.chooseTanMethod(USER, { tan_method: '999', tan_medium: null }),
        ),
      'unsupported-tan-method',
    );
    await expectCode(
      () =>
        harness.run(() =>
          harness.setup.chooseTanMethod(USER, { tan_method: PUSH_TAN.id, tan_medium: null }),
        ),
      'unsupported-tan-method',
    );
    expect((await harness.run(() => harness.setup.state(USER))).step).toBe('tan-method');
  });

  it('turns a rejected PIN into the failed step', async () => {
    const harness: Harness = await createHarness(
      bankScript({ failures: { synchronize: 'pin-rejected' } }),
    );
    await harness.run(() => harness.setup.start(USER, START));

    expect(await waitForStep(harness, 'failed')).toEqual({
      step: 'failed',
      error: 'pin-rejected',
      trace_id: null,
    });
    // A new start replaces the failed setup.
    expect(await harness.run(() => harness.setup.start(USER, START))).toEqual({
      step: 'connecting',
    });
  });

  it('refuses steps out of order, with no setup, while a dialog runs and in demo mode', async () => {
    const held = gate();
    const harness: Harness = await createHarness(
      bankScript({ gates: { synchronize: held.promise } }),
    );
    await expectCode(() => harness.run(() => harness.setup.state(USER)), 'no-setup');
    await harness.run(() => harness.setup.start(USER, START));

    await expectCode(() => harness.run(() => harness.setup.start(USER, START)), 'busy');
    await expectCode(
      () => harness.run(() => harness.setup.complete(USER, { ...COMPLETE, links: [] })),
      'busy',
    );
    held.open();
    await waitForStep(harness, 'tan-method');
    await expectCode(
      () => harness.run(() => harness.setup.complete(USER, { ...COMPLETE, links: [] })),
      'wrong-step',
    );
    await expectCode(() => harness.run(() => harness.setup.answerTan(USER, {})), 'no-challenge');

    const demo: SetupService = new SetupService({
      dataSource: 'demo',
      sessions: harness.bank.factory,
      registry: harness.registry,
      crypto: harness.crypto,
      accounts: harness.accounts,
      bankConnections: harness.bankConnections,
      sync: harness.sync,
    });
    await expectCode(() => harness.run(() => demo.start(USER, START)), 'demo-mode');
  });

  it('validates the links and keeps the setup at the accounts step', async () => {
    const harness: Harness = await createHarness(bankScript());
    await atTanMethod(harness);
    await harness.run(() =>
      harness.setup.chooseTanMethod(USER, { tan_method: PHOTO_TAN.id, tan_medium: null }),
    );
    await waitForStep(harness, 'accounts');
    const otherConnection: number = await harness.run(() =>
      harness.bankConnections.create({
        bank_code: '12030000',
        bank_name: 'Other',
        server_url: 'https://fints.example.com/',
        login_name: 'bob',
        customer_id: null,
        tan_method: '902',
        tan_medium: null,
        banking_information: {},
        pin: null,
      }),
    );
    const taken: number = await seedAccount(harness.db, {
      ...MALVA_ACCOUNT,
      iban: null,
      bank_connection_id: otherConnection,
      bank_account_number: '1',
      bank_subaccount: null,
    });
    const complete = (request: BankConnectionSetupCompleteRequest) => () =>
      harness.run(() => harness.setup.complete(USER, request));

    await expectCode(complete({ ...COMPLETE, store_pin: false, links: [] }), 'pin-required');
    await expectCode(
      complete({ ...COMPLETE, links: [{ key: 'nope/', target: { kind: 'skip' } }] }),
      'not-found',
    );
    await expectCode(
      complete({
        ...COMPLETE,
        links: [{ key: CHECKING_KEY, target: { kind: 'existing', account_id: taken } }],
      }),
      'conflict',
    );
    await expectCode(
      complete({
        ...COMPLETE,
        links: [{ key: CHECKING_KEY, target: { kind: 'existing', account_id: 9999 } }],
      }),
      'not-found',
    );

    expect((await harness.run(() => harness.setup.state(USER))).step).toBe('accounts');
    expect(await harness.run(() => harness.bankConnections.list())).toHaveLength(1);
    // Without storing the PIN, a connection with automatic sync off is fine.
    const response = await harness.run(() =>
      harness.setup.complete(USER, {
        sync_interval: 'off',
        store_pin: false,
        first_sync: 'since-last-transaction',
        links: [],
      }),
    );
    const stored: BankConnection | null = await harness.run(() =>
      harness.bankConnections.get(response.connection_id),
    );
    expect(stored).toMatchObject({ has_pin: false, sync_interval: 'off' });
  });

  it('keeps the setups of two users apart', async () => {
    const harness: Harness = await createHarness(bankScript());
    await atAccounts(harness, USER);

    await expectCode(
      () => harness.runAs(OTHER_USER, () => harness.setup.state(OTHER_USER)),
      'no-setup',
    );
    await atTanMethod(harness, OTHER_USER);
    await harness.runAs(OTHER_USER, () => harness.setup.cancel(OTHER_USER));
    expect((await harness.run(() => harness.setup.state(USER))).step).toBe('accounts');
  });

  it.each([
    ['the same existing account', 'existing'],
    ['a new account for the same bank account', 'new'],
  ] as const)('refuses %s to the second of two setups completed at once', async (_name, kind) => {
    const harness: Harness = await createHarness(bankScript());
    const accountId: number = await seedAccount(harness.db, { ...MALVA_ACCOUNT, iban: null });
    await atAccounts(harness, USER);
    await atAccounts(harness, OTHER_USER);
    const complete = (user: string): Promise<{ connection_id: number }> =>
      harness.runAs(user, () =>
        harness.setup.complete(user, {
          sync_interval: 'off',
          store_pin: true,
          first_sync: 'all',
          links: [
            {
              key: CHECKING_KEY,
              target:
                kind === 'existing'
                  ? { kind, account_id: accountId }
                  : { kind, label: null, type: null },
            },
          ],
        }),
      );

    const results = await Promise.allSettled([complete(USER), complete(OTHER_USER)]);

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { code: 'conflict' },
    });
    const connections: BankConnection[] = await harness.run(() => harness.bankConnections.list());
    expect(connections).toHaveLength(1);
    const accounts: AccountRow[] = await harness.run(() => harness.accounts.list());
    expect(accounts.filter((row) => row.bank_connection_id !== null)).toHaveLength(1);
    expect(accounts).toHaveLength(kind === 'existing' ? 1 : 2);
    const connectionId: number = connections[0]!.id;
    await vi.waitFor(async () => {
      const state: ConnectionSyncState = await harness.run(() =>
        harness.sync.state({ connectionId }),
      );
      expect(state.running).toBe(false);
    });
  });

  it('refuses to complete on another database than the accounts were matched against', async () => {
    const harness: Harness = await createHarness(bankScript());
    await atAccounts(harness, USER);
    const replaced: Db = await createTestDb();

    await expectCode(
      () =>
        runWithUserContext({ user: USER, database: replaced }, () =>
          harness.setup.complete(USER, { ...COMPLETE, links: [] }),
        ),
      'conflict',
    );
    expect(await replaced.query('SELECT id FROM bank_connections')).toEqual([]);
    await replaced.close();
  });

  it('expires 15 minutes after the last step, cancelling an open challenge', async () => {
    const harness: Harness = await createHarness(
      bankScript({ tans: { synchronize: { challenge: PHOTO_CHALLENGE } } }),
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await harness.run(() => harness.setup.start(USER, START));
    await vi.waitFor(async () => {
      expect((await harness.run(() => harness.setup.state(USER))).step).toBe('tan-method');
    });

    vi.advanceTimersByTime(SETUP_EXPIRY_MS - 1000);
    await harness.run(() =>
      harness.setup.chooseTanMethod(USER, { tan_method: PHOTO_TAN.id, tan_medium: null }),
    );
    await vi.waitFor(async () => {
      expect((await harness.run(() => harness.setup.state(USER))).step).toBe('tan');
    });
    // The step counted as activity: the setup lives on past the first 15 minutes.
    vi.advanceTimersByTime(2000);
    expect((await harness.run(() => harness.setup.state(USER))).step).toBe('tan');

    vi.advanceTimersByTime(SETUP_EXPIRY_MS);
    await expectCode(() => harness.run(() => harness.setup.state(USER)), 'no-setup');
    expect(harness.registry.challenge(`${USER}:setup`)).toBeNull();
  });
});
