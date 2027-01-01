import { describe, expect, it } from 'vitest';
import type { TanMethodOption } from '@malva/shared/contracts/bank-connections';
import { createFakeBank, fakeBankKey } from './fake-bank';
import type { FakeBankScript } from './fake-bank';
import { FintsError } from './fints-session';
import type {
  FintsAccountRef,
  FintsBankAccount,
  FintsLogin,
  FintsSession,
  FintsStatement,
  PendingChallenge,
  TanPrompt,
} from './fints-session';

const login: FintsLogin = {
  bankCode: '12345678',
  serverUrl: 'https://bank.invalid/fints',
  loginName: 'user',
  customerId: null,
  pin: 'secret',
  tanMethod: null,
  tanMedium: null,
  bankingInformation: null,
};

const methods: readonly TanMethodOption[] = [
  { id: '902', name: 'App', decoupled: true, media: [], media_required: false, supported: true },
  {
    id: '911',
    name: 'Flicker',
    decoupled: false,
    media: [],
    media_required: false,
    supported: false,
  },
];

const account: FintsBankAccount = {
  accountNumber: '1234',
  subaccount: null,
  iban: 'DE02100100100006820101',
  bic: null,
  name: 'Giro',
  holderName: 'Max',
  currency: 'EUR',
  kind: 'checking',
  syncable: true,
};
const ref: FintsAccountRef = { accountNumber: '1234', subaccount: null };
const statement: FintsStatement = {
  entries: [],
  closingBalance: { amount: 10, date: '2026-01-02' },
};

const baseScript: FakeBankScript = {
  tanMethods: methods,
  accounts: [account],
  statements: { [fakeBankKey(ref)]: statement },
  balances: { [fakeBankKey(ref)]: { amount: 10, date: '2026-01-02' } },
};

const onBankAnswers = (): void => undefined;

const noPrompt: TanPrompt = {
  request: (): Promise<string | undefined> => Promise.reject(new Error('unexpected TAN')),
  settled: (): void => undefined,
};

describe('createFakeBank', () => {
  it('lists the TAN methods first and the accounts after a method is selected', async () => {
    const bank = createFakeBank(baseScript);
    const session: FintsSession = bank.factory({ login, prompt: noPrompt, onBankAnswers });

    const first = await session.synchronize();
    expect(first.tanMethods).toEqual(methods);
    expect(first.accounts).toEqual([]);

    session.selectTanMethod('902', null);
    const second = await session.synchronize();
    expect(second.accounts).toEqual([account]);
    expect(second.tanMethod).toBe('902');
    expect(bank.calls.logins).toEqual([login]);
    expect(bank.calls.operations.map((call) => call.operation)).toEqual([
      'synchronize',
      'selectTanMethod',
      'synchronize',
    ]);
  });

  it('rejects an unsupported TAN method', () => {
    const session: FintsSession = createFakeBank(baseScript).factory({
      login,
      prompt: noPrompt,
      onBankAnswers,
    });

    expect(() => session.selectTanMethod('911', null)).toThrow(FintsError);
  });

  it('serves scripted statements and balances', async () => {
    const session: FintsSession = createFakeBank(baseScript).factory({
      login,
      prompt: noPrompt,
      onBankAnswers,
    });

    await expect(
      session.getStatements({ account: ref, from: null, to: '2026-01-02' }),
    ).resolves.toBe(statement);
    await expect(session.getBalance(ref)).resolves.toEqual({ amount: 10, date: '2026-01-02' });
    await expect(session.getBalance({ accountNumber: '9', subaccount: null })).rejects.toThrow(
      'no balance',
    );
  });

  it('asks a typed TAN through the prompt and records it', async () => {
    const challenge: PendingChallenge = {
      kind: 'tan',
      message: null,
      image: null,
      pollDelayMs: null,
    };
    let settled = false;
    const prompt: TanPrompt = {
      request: (): Promise<string | undefined> => Promise.resolve('123456'),
      settled: (): void => {
        settled = true;
      },
    };
    const bank = createFakeBank({ ...baseScript, tans: { getBalance: { challenge } } });

    await bank.factory({ login, prompt, onBankAnswers }).getBalance(ref);

    expect(bank.calls.tans).toEqual(['123456']);
    expect(settled).toBe(true);
  });

  it('polls a decoupled challenge the scripted number of times', async () => {
    const challenge: PendingChallenge = {
      kind: 'decoupled',
      message: null,
      image: null,
      pollDelayMs: 1,
    };
    let requests = 0;
    const prompt: TanPrompt = {
      request: (): Promise<string | undefined> => {
        requests += 1;
        return Promise.resolve(undefined);
      },
      settled: (): void => undefined,
    };
    const bank = createFakeBank({
      ...baseScript,
      tans: { getBalance: { challenge, polls: 3 } },
    });

    await bank.factory({ login, prompt, onBankAnswers }).getBalance(ref);

    expect(requests).toBe(3);
  });

  it('reports the scripted answers at the start and after each status poll', async () => {
    const challenge: PendingChallenge = {
      kind: 'decoupled',
      message: null,
      image: null,
      pollDelayMs: 1,
    };
    const bank = createFakeBank({
      ...baseScript,
      tans: { getBalance: { challenge, polls: 2 } },
      answers: { getBalance: [{ code: 3955, text: 'Bitte freigeben' }] },
    });
    let reports: number = 0;
    const prompt: TanPrompt = {
      request: (): Promise<string | undefined> => Promise.resolve(undefined),
      settled: (): void => undefined,
    };

    await bank
      .factory({
        login,
        prompt,
        onBankAnswers: (): void => {
          reports += 1;
        },
      })
      .getBalance(ref);

    expect(reports).toBe(3);
  });

  it('fails an operation with the scripted code', async () => {
    const bank = createFakeBank({ ...baseScript, failures: { synchronize: 'bank-unreachable' } });

    await expect(
      bank.factory({ login, prompt: noPrompt, onBankAnswers }).synchronize(),
    ).rejects.toMatchObject({
      code: 'bank-unreachable',
    });
  });

  it('holds an operation open until its gate opens', async () => {
    let open: () => void = (): void => undefined;
    const gate: Promise<void> = new Promise<void>((resolve: () => void): void => {
      open = resolve;
    });
    const session: FintsSession = createFakeBank({
      ...baseScript,
      gates: { getBalance: gate },
    }).factory({
      login,
      prompt: noPrompt,
      onBankAnswers,
    });
    let done = false;
    const pending: Promise<unknown> = session.getBalance(ref).then((): void => {
      done = true;
    });

    await Promise.resolve();
    expect(done).toBe(false);
    open();
    await pending;
    expect(done).toBe(true);
  });
});
