import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type {
  AccountType,
  BankAccount,
  BankAnswer,
  BankingInformation,
  BPD,
  ClientResponse,
  Statement,
  Transaction,
} from 'lib-fints' with { 'resolution-mode': 'import' };
import { FintsError } from './fints-session';
import type {
  BankMessage,
  FintsLogin,
  FintsSession,
  FintsSessionFactory,
  FintsStatement,
  FintsSynchronization,
  PendingChallenge,
  TanPrompt,
} from './fints-session';
import { createLibFintsSessionFactory, fintsProductVersion } from './lib-fints-session';

type TanMethod = BPD['supportedTanMethods'][number];
type TanMediaRequirement = TanMethod['tanMediaRequirement'];
type ResponseMock = Mock<(...args: never[]) => Promise<ClientResponse>>;

/** A stand-in for lib-fints: a config holding the banking information and scripted client calls. */
const fake = vi.hoisted(() => {
  class FakeConfig {
    tanMethodId: number | undefined;
    tanMediaName: string | undefined;
    constructor(
      public bankingInformation: BankingInformation,
      tanMethodId: number | undefined,
    ) {
      this.tanMethodId = tanMethodId;
    }
    get selectedTanMethod(): TanMethod | undefined {
      return this.bankingInformation.bpd?.supportedTanMethods.find(
        (method: TanMethod) => method.id === this.tanMethodId,
      );
    }
  }

  class FakeClient {
    readonly selectTanMethod: Mock<(id: number) => void> = vi.fn((id: number): void => {
      this.config.tanMethodId = id;
    });
    readonly selectTanMedia: Mock<(name: string) => void> = vi.fn((name: string): void => {
      this.config.tanMediaName = name;
    });
    readonly synchronize: ResponseMock = vi.fn();
    readonly synchronizeWithTan: ResponseMock = vi.fn();
    readonly getAccountBalance: ResponseMock = vi.fn();
    readonly getAccountBalanceWithTan: ResponseMock = vi.fn();
    readonly getAccountStatements: ResponseMock = vi.fn();
    readonly getAccountStatementsWithTan: ResponseMock = vi.fn();
    readonly getCreditCardStatements: ResponseMock = vi.fn();
    readonly getCreditCardStatementsWithTan: ResponseMock = vi.fn();
    readonly canGetAccountBalance: Mock<(account: BankAccount) => boolean> = vi.fn(
      (account: BankAccount): boolean => account.accountType !== 'SecuritiesAccount',
    );
    readonly canGetAccountStatements: Mock<(account: BankAccount) => boolean> = vi.fn(
      (account: BankAccount): boolean => account.accountType === 'CheckingAccount',
    );
    readonly canGetCreditCardStatements: Mock<(account: BankAccount) => boolean> = vi.fn(
      (account: BankAccount): boolean => account.accountNumber === '4111',
    );

    constructor(readonly config: FakeConfig) {
      state.clients.push(this);
      state.setup(this);
    }
  }

  const state: {
    clients: FakeClient[];
    setup: (client: FakeClient) => void;
  } = { clients: [], setup: (): void => undefined };

  const forFirstTimeUse: Mock<(...args: unknown[]) => FakeConfig> = vi.fn(
    (): FakeConfig => new FakeConfig({ systemId: '0', bankMessages: [] }, undefined),
  );
  const fromBankingInformation: Mock<(...args: unknown[]) => FakeConfig> = vi.fn(
    (...args: unknown[]): FakeConfig =>
      new FakeConfig(args[2] as BankingInformation, args[5] as number | undefined),
  );
  return { FakeConfig, FakeClient, state, forFirstTimeUse, fromBankingInformation };
});

vi.mock('lib-fints', () => ({
  FinTSClient: fake.FakeClient,
  FinTSConfig: {
    forFirstTimeUse: fake.forFirstTimeUse,
    fromBankingInformation: fake.fromBankingInformation,
  },
}));

type FakeClient = InstanceType<typeof fake.FakeClient>;

const PIN = '98765';
const PRODUCT_ID = 'ABCDEFGHIJKLMNOPQRSTUVWXY';

const NOT_ALLOWED: TanMediaRequirement = 0 as TanMediaRequirement;

const PHOTO_TAN: TanMethod = {
  id: 902,
  name: 'photoTAN-Verfahren',
  version: 7,
  isDecoupled: false,
  activeTanMediaCount: 1,
  activeTanMedia: ['Handy'],
  tanMediaRequirement: 2 as TanMediaRequirement,
};
const APP: TanMethod = {
  id: 923,
  name: 'App-Freigabe',
  version: 7,
  isDecoupled: true,
  activeTanMediaCount: 0,
  activeTanMedia: [],
  tanMediaRequirement: NOT_ALLOWED,
  decoupled: {
    maxStatusRequests: 60,
    waitingSecondsBeforeFirstStatusRequest: 7,
    waitingSecondsBetweenStatusRequests: 1,
    manualConfirmationAllowed: true,
    autoConfirmationAllowed: false,
  },
};
const CHIPTAN_OPTISCH: TanMethod = { ...PHOTO_TAN, id: 911, name: 'chipTAN optisch' };
const SMART_TAN: TanMethod = { ...PHOTO_TAN, id: 912, name: 'Smart-TAN' };
const NOT_OFFERED: TanMethod = { ...PHOTO_TAN, id: 900, name: 'iTAN' };

function bpd(): BPD {
  return {
    version: 1,
    countryCode: 280,
    bankId: '12345678',
    bankName: 'Testbank',
    maxTransactionsPerMessage: 1,
    supportedLanguages: [],
    supportedHbciVersions: [300],
    url: 'https://fints.example.test',
    supportedTanMethods: [PHOTO_TAN, APP, CHIPTAN_OPTISCH, SMART_TAN, NOT_OFFERED],
    availableTanMethodIds: [902, 923, 911, 912],
    allowedTransactions: [
      {
        transId: 'HKTAN',
        tanRequired: false,
        versions: [7],
        params: {
          tanMethods: [
            { secFunc: 902, zkaMethod: 'MS1', methodName: 'photoTAN-Verfahren' },
            { secFunc: 912, zkaMethod: 'HHDOPT1', methodName: 'Smart-TAN' },
          ],
        },
      },
    ],
  };
}

function bankAccount(overrides: Partial<BankAccount>): BankAccount {
  return {
    accountNumber: '1234567',
    bank: { country: 280, bankId: '12345678' },
    customerId: 'kunde',
    accountType: 'CheckingAccount' as AccountType,
    currency: 'EUR',
    holder1: 'Erika Mustermann',
    iban: 'DE02120300000000202051',
    bic: 'BYLADEM1001',
    product: 'Girokonto',
    ...overrides,
  };
}

const CHECKING: BankAccount = bankAccount({});
const DEPOT: BankAccount = bankAccount({
  subAccountId: '01',
  accountType: 'SecuritiesAccount' as AccountType,
  iban: undefined,
  product: 'Depot',
});
const CARD: BankAccount = bankAccount({
  accountNumber: '4111',
  accountType: 'Miscellaneous' as AccountType,
  iban: undefined,
  product: 'Visa',
});

function infoWithAccounts(): BankingInformation {
  return {
    systemId: 'sys-1',
    bankMessages: [],
    bpd: bpd(),
    upd: { version: 1, usage: 0 as never, bankAccounts: [CHECKING, DEPOT, CARD] },
  };
}

function ok<T extends object>(extra: T): ClientResponse & T {
  return {
    dialogId: 'd1',
    success: true,
    bankingInformationUpdated: false,
    bankAnswers: [{ code: 20, text: 'Auftrag ausgeführt' }],
    requiresTan: false,
    ...extra,
  };
}

function tanRequired(extra: Partial<ClientResponse>): ClientResponse {
  return ok({
    requiresTan: true,
    tanReference: 'ref-1',
    tanChallenge: 'Bitte freigeben',
    ...extra,
  });
}

function refused(answers: BankAnswer[]): ClientResponse {
  return ok({ success: false, bankAnswers: answers });
}

function login(overrides: Partial<FintsLogin>): FintsLogin {
  return {
    bankCode: '12345678',
    serverUrl: 'https://fints.example.test',
    loginName: 'erika',
    customerId: null,
    pin: PIN,
    tanMethod: null,
    tanMedium: null,
    bankingInformation: null,
    ...overrides,
  };
}

interface FakePrompt extends TanPrompt {
  readonly request: Mock<(challenge: PendingChallenge) => Promise<string | undefined>>;
  readonly settled: Mock<() => void>;
}

function fakePrompt(): FakePrompt {
  return { request: vi.fn(), settled: vi.fn() };
}

const onBankAnswers = (): void => undefined;

const factory: FintsSessionFactory = createLibFintsSessionFactory({
  productId: PRODUCT_ID,
  productVersion: '0.1',
});

function onlyClient(): FakeClient {
  expect(fake.state.clients).toHaveLength(1);
  return fake.state.clients[0];
}

async function rejection(promise: Promise<unknown>): Promise<FintsError> {
  const error: unknown = await promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (reason: unknown) => reason,
  );
  if (!(error instanceof FintsError)) throw error;
  return error;
}

beforeEach(() => {
  fake.state.clients = [];
  fake.state.setup = (): void => undefined;
  fake.forFirstTimeUse.mockClear();
  fake.fromBankingInformation.mockClear();
});

describe('createLibFintsSessionFactory', () => {
  it('refuses to create a session without a product ID', () => {
    const noId: FintsSessionFactory = createLibFintsSessionFactory({
      productId: null,
      productVersion: '0.1',
    });

    expect(() => noId({ login: login({}), prompt: fakePrompt(), onBankAnswers })).toThrow(
      expect.objectContaining({ code: 'fints-unavailable' }),
    );
  });

  it('refuses a product version longer than FinTS allows', () => {
    expect(() =>
      createLibFintsSessionFactory({ productId: PRODUCT_ID, productVersion: '10.123' }),
    ).toThrow('longer than 5');
  });

  it('derives the product version from a package version', () => {
    expect(fintsProductVersion('1.12.3')).toBe('1.12');
  });
});

describe('synchronize', () => {
  it('lists the TAN methods on first contact, marking chipTAN flicker methods unsupported', async () => {
    fake.state.setup = (client: FakeClient): void => {
      client.synchronize.mockImplementation(async () => {
        client.config.bankingInformation.bpd = bpd();
        return ok({});
      });
    };
    const session: FintsSession = factory({
      login: login({}),
      prompt: fakePrompt(),
      onBankAnswers,
    });

    const result: FintsSynchronization = await session.synchronize();

    expect(fake.forFirstTimeUse).toHaveBeenCalledWith(
      PRODUCT_ID,
      '0.1',
      'https://fints.example.test',
      '12345678',
      'erika',
      PIN,
      undefined,
    );
    expect(result.tanMethod).toBeNull();
    expect(result.accounts).toEqual([]);
    expect(result.tanMethods).toEqual([
      {
        id: '902',
        name: 'photoTAN-Verfahren',
        decoupled: false,
        media: ['Handy'],
        media_required: true,
        supported: true,
      },
      {
        id: '923',
        name: 'App-Freigabe',
        decoupled: true,
        media: [],
        media_required: false,
        supported: true,
      },
      expect.objectContaining({ id: '911', supported: false }),
      expect.objectContaining({ id: '912', supported: false }),
    ]);
  });

  it('fetches the accounts after a method is selected, polling a decoupled approval', async () => {
    fake.state.setup = (client: FakeClient): void => {
      client.synchronize
        .mockImplementationOnce(async () => {
          client.config.bankingInformation.bpd = bpd();
          return ok({});
        })
        .mockResolvedValueOnce(tanRequired({}));
      client.synchronizeWithTan
        .mockResolvedValueOnce(tanRequired({ tanChallenge: 'Noch nicht freigegeben' }))
        .mockImplementationOnce(async () => {
          client.config.bankingInformation = infoWithAccounts();
          return ok({});
        });
    };
    const prompt: FakePrompt = fakePrompt();
    prompt.request.mockResolvedValue(undefined);
    const session: FintsSession = factory({ login: login({}), prompt, onBankAnswers });
    await session.synchronize();

    session.selectTanMethod('923', null);
    const result: FintsSynchronization = await session.synchronize();

    const client: FakeClient = onlyClient();
    expect(client.selectTanMethod).toHaveBeenCalledWith(923);
    expect(prompt.request.mock.calls).toEqual([
      [{ kind: 'decoupled', message: 'Bitte freigeben', image: null, pollDelayMs: 7000 }],
      // The bank states 1 s between status requests; Malva never polls faster than 2 s.
      [{ kind: 'decoupled', message: 'Noch nicht freigegeben', image: null, pollDelayMs: 2000 }],
    ]);
    expect(client.synchronizeWithTan).toHaveBeenCalledWith('ref-1', undefined);
    expect(prompt.settled).toHaveBeenCalled();
    expect(result.tanMethod).toBe('923');
    expect(result.accounts).toEqual([
      {
        accountNumber: '1234567',
        subaccount: null,
        iban: 'DE02120300000000202051',
        bic: 'BYLADEM1001',
        name: 'Girokonto',
        holderName: 'Erika Mustermann',
        currency: 'EUR',
        kind: 'checking',
        syncable: true,
      },
      expect.objectContaining({ subaccount: '01', kind: 'securities', syncable: false }),
      expect.objectContaining({ accountNumber: '4111', kind: 'other', syncable: true }),
    ]);
  });

  it('selects the stored TAN method and medium and synchronizes once', async () => {
    fake.state.setup = (client: FakeClient): void => {
      client.synchronize.mockResolvedValue(ok({}));
    };
    const session: FintsSession = factory({
      login: login({
        tanMethod: '902',
        tanMedium: 'Handy',
        bankingInformation: infoWithAccounts(),
      }),
      prompt: fakePrompt(),
      onBankAnswers,
    });

    const result: FintsSynchronization = await session.synchronize();

    const client: FakeClient = onlyClient();
    expect(fake.fromBankingInformation.mock.calls[0][5]).toBe(902);
    expect(client.selectTanMedia).toHaveBeenCalledWith('Handy');
    expect(client.synchronize).toHaveBeenCalledTimes(1);
    expect(result.tanMethod).toBe('902');
    expect(result.accounts).toHaveLength(3);
  });

  it('passes a photoTAN image to the prompt and the typed TAN to the bank', async () => {
    const image: Uint8Array = new Uint8Array([1, 2, 3]);
    fake.state.setup = (client: FakeClient): void => {
      client.synchronize.mockResolvedValue(
        tanRequired({ tanPhoto: { mimeType: 'image/png', image }, tanChallengeHhdUc: 'raw' }),
      );
      client.synchronizeWithTan.mockResolvedValue(ok({}));
    };
    const prompt: FakePrompt = fakePrompt();
    prompt.request.mockResolvedValue('123456');
    const session: FintsSession = factory({
      login: login({ tanMethod: '902', bankingInformation: infoWithAccounts() }),
      prompt,
      onBankAnswers,
    });

    await session.synchronize();

    expect(prompt.request).toHaveBeenCalledWith({
      kind: 'phototan',
      message: 'Bitte freigeben',
      image: { mimeType: 'image/png', bytes: image },
      pollDelayMs: null,
    });
    expect(onlyClient().synchronizeWithTan).toHaveBeenCalledWith('ref-1', '123456');
  });

  it('refuses a chipTAN flicker challenge', async () => {
    fake.state.setup = (client: FakeClient): void => {
      // lib-fints reads any HHD UC challenge as a photo; a flicker code has no image MIME type.
      client.synchronize.mockResolvedValue(
        tanRequired({
          tanPhoto: { mimeType: '\u0001\u0002', image: new Uint8Array([9]) },
          tanChallengeHhdUc: '\u0002\u0001',
        }),
      );
    };
    const session: FintsSession = factory({
      login: login({ tanMethod: '902', bankingInformation: infoWithAccounts() }),
      prompt: fakePrompt(),
      onBankAnswers,
    });

    const error: FintsError = await rejection(session.synchronize());

    expect(error.code).toBe('unsupported-tan-method');
  });
});

describe('selectTanMethod', () => {
  it('throws before the bank parameters are known', () => {
    const session: FintsSession = factory({
      login: login({}),
      prompt: fakePrompt(),
      onBankAnswers,
    });

    expect(() => session.selectTanMethod('902', null)).toThrow('Synchronize');
  });

  it.each(['911', '912', '900'])('refuses method %s', (id: string) => {
    const session: FintsSession = factory({
      login: login({ bankingInformation: infoWithAccounts() }),
      prompt: fakePrompt(),
      onBankAnswers,
    });

    expect(() => session.selectTanMethod(id, null)).toThrow(
      expect.objectContaining({ code: 'unsupported-tan-method' }),
    );
  });
});

describe('bank refusals', () => {
  async function refusal(response: Promise<ClientResponse>): Promise<FintsError> {
    fake.state.setup = (client: FakeClient): void => {
      client.synchronize.mockReturnValue(response);
    };
    const session: FintsSession = factory({
      login: login({}),
      prompt: fakePrompt(),
      onBankAnswers,
    });
    return rejection(session.synchronize());
  }

  it('maps a wrong PIN and never repeats the PIN', async () => {
    const error: FintsError = await refusal(
      Promise.resolve(refused([{ code: 9942, text: `PIN ${PIN} falsch` }])),
    );

    expect(error.code).toBe('pin-rejected');
    expect(error.message).toContain('9942');
    expect(error.message).not.toContain(PIN);
  });

  it('reads code 9340 as a wrong PIN and keeps the codes for the log', async () => {
    const error: FintsError = await refusal(
      Promise.resolve(
        refused([
          { code: 9050, text: 'Teilweise fehlerhaft' },
          { code: 9340, text: 'Signatur falsch' },
        ]),
      ),
    );

    expect(error.code).toBe('pin-rejected');
    expect(error.bankCodes).toEqual([9050, 9340]);
  });

  it('fails when the library complained about an answer it returned as empty', async () => {
    fake.state.setup = (client: FakeClient): void => {
      client.synchronize.mockImplementation(async (): Promise<ClientResponse> => {
        // eslint-disable-next-line no-console -- what lib-fints does with an unreadable statement
        console.warn('CAMT parsing failed:', 'canary');
        return ok({});
      });
    };
    const session: FintsSession = factory({
      login: login({}),
      prompt: fakePrompt(),
      onBankAnswers,
    });
    const error: FintsError = await rejection(session.synchronize());

    expect(error.code).toBe('unreadable-answer');
    expect(error.message).not.toContain('canary');
  });

  it('maps a locked login', async () => {
    const error: FintsError = await refusal(
      Promise.resolve(refused([{ code: 9938, text: 'Zugang gesperrt' }])),
    );

    expect(error.code).toBe('login-rejected');
  });

  it('keeps the bank codes of any other refusal', async () => {
    const error: FintsError = await refusal(
      Promise.resolve(refused([{ code: 9078, text: 'Produkt nicht registriert' }])),
    );

    expect(error.code).toBe('bank-refused');
    expect(error.message).toContain('9078 Produkt nicht registriert');
  });

  it('maps a failed request to bank-unreachable', async () => {
    const error: FintsError = await refusal(
      Promise.reject(new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND') })),
    );

    expect(error.code).toBe('bank-unreachable');
    expect(error.message).toContain('ENOTFOUND');
  });

  it('lets other errors propagate unchanged', async () => {
    const original: Error = new Error('lib-fints broke');
    fake.state.setup = (client: FakeClient): void => {
      client.synchronize.mockRejectedValue(original);
    };
    const session: FintsSession = factory({
      login: login({}),
      prompt: fakePrompt(),
      onBankAnswers,
    });

    await expect(session.synchronize()).rejects.toBe(original);
  });
});

describe('bank answers', () => {
  it('reports those of every response, also a TAN request and a refusal, without PIN or TAN', async () => {
    fake.state.setup = (client: FakeClient): void => {
      client.synchronize.mockResolvedValue(
        tanRequired({ bankAnswers: [{ code: 30, text: `TAN für PIN ${PIN}` }] }),
      );
      client.synchronizeWithTan.mockResolvedValue(
        refused([{ code: 9941, text: `TAN 123456 falsch, PIN ${PIN}` }]),
      );
    };
    const reported: BankMessage[][] = [];
    const prompt: FakePrompt = fakePrompt();
    prompt.request.mockResolvedValue('123456');
    const session: FintsSession = factory({
      login: login({}),
      prompt,
      onBankAnswers: (answers: readonly BankMessage[]): void => {
        reported.push([...answers]);
      },
    });

    const error: FintsError = await rejection(session.synchronize());

    expect(reported).toEqual([
      [{ code: 30, text: 'TAN für PIN ***' }],
      [{ code: 9941, text: 'TAN *** falsch, PIN ***' }],
    ]);
    expect(error.message).not.toContain('123456');
    expect(prompt.settled).toHaveBeenCalledWith(false);
  });
});

function transaction(overrides: Partial<Transaction>): Transaction {
  return {
    valueDate: new Date(2026, 11, 2),
    entryDate: new Date(2026, 11, 2),
    fundsCode: 'PMNT',
    amount: -12.34,
    transactionType: 'ICDT',
    customerReference: 'E2E-1',
    bankReference: 'BANKREF-1',
    transactionCode: 'ESCT',
    bookingText: 'Überweisung',
    purpose: 'Strom Dezember',
    remoteName: 'Stadtwerke',
    remoteAccountNumber: 'DE89370400440532013000',
    remoteBankId: 'COBADEFFXXX',
    e2eReference: 'E2E-1',
    mandateReference: 'M-1',
    ...overrides,
  };
}

describe('getStatements', () => {
  function sessionWith(setup: (client: FakeClient) => void): FintsSession {
    fake.state.setup = setup;
    return factory({
      login: login({ tanMethod: '902', bankingInformation: infoWithAccounts() }),
      prompt: fakePrompt(),
      onBankAnswers,
    });
  }

  it('fetches account statements for the UPD account and maps the booked entries', async () => {
    const opening: Statement['openingBalance'] = {
      date: new Date(2026, 11, 1),
      currency: 'EUR',
      value: 100,
    };
    const closingDate: Date = new Date(2026, 11, 3);
    const statements: Statement[] = [
      {
        openingBalance: opening,
        closingBalance: { date: new Date(2026, 11, 2), currency: 'EUR', value: 87.66 },
        transactions: [transaction({})],
      },
      {
        // lib-fints's CAMT parser fills a missing opening balance with 0 on the closing date.
        openingBalance: { date: closingDate, currency: 'EUR', value: 0 },
        closingBalance: { date: closingDate, currency: 'EUR', value: 187.66 },
        transactions: [
          transaction({
            entryDate: new Date(2026, 11, 3),
            valueDate: new Date(2026, 11, 3),
            amount: 100,
            customerReference: 'NOTPROVIDED',
            e2eReference: 'NOTPROVIDED',
            bankReference: '',
          }),
        ],
      },
    ];
    const session: FintsSession = sessionWith((client: FakeClient): void => {
      client.getAccountStatements.mockResolvedValue(ok({ statements }));
    });

    const result: FintsStatement = await session.getStatements({
      account: { accountNumber: '1234567', subaccount: null },
      from: '2026-12-01',
      to: '2026-12-03',
    });

    expect(onlyClient().getAccountStatements).toHaveBeenCalledWith(
      CHECKING,
      new Date('2026-12-01T00:00:00Z'),
      new Date('2026-12-03T00:00:00Z'),
    );
    expect(result.entries).toEqual([
      {
        booking_date: '2026-12-02',
        value_date: '2026-12-02',
        amount: -12.34,
        balance: 87.66,
        counterparty_name: 'Stadtwerke',
        counterparty_name2: null,
        counterparty_account: 'DE89370400440532013000',
        counterparty_bank_code: 'COBADEFFXXX',
        purpose: 'Strom Dezember',
        booking_text: 'Überweisung',
        transaction_code: 'ESCT',
        end_to_end_id: 'E2E-1',
        purpose_code: null,
        customer_reference: null,
        mandate_id: 'M-1',
        creditor_id: null,
        pending: false,
        bank_reference: 'BANKREF-1',
      },
      expect.objectContaining({
        booking_date: '2026-12-03',
        amount: 100,
        balance: null,
        end_to_end_id: null,
        bank_reference: null,
      }),
    ]);
    expect(result.closingBalance).toEqual({ amount: 187.66, date: '2026-12-03' });
  });

  it('omits the start date when the request has none', async () => {
    const session: FintsSession = sessionWith((client: FakeClient): void => {
      client.getAccountStatements.mockResolvedValue(ok({ statements: [] }));
    });

    const result: FintsStatement = await session.getStatements({
      account: { accountNumber: '1234567', subaccount: null },
      from: null,
      to: '2026-12-03',
    });

    expect(onlyClient().getAccountStatements).toHaveBeenCalledWith(
      CHECKING,
      undefined,
      new Date('2026-12-03T00:00:00Z'),
    );
    expect(result).toEqual({ entries: [], closingBalance: null });
  });

  it('fetches credit card statements for a card', async () => {
    const session: FintsSession = sessionWith((client: FakeClient): void => {
      client.getCreditCardStatements.mockResolvedValue(
        ok({
          balance: { date: new Date('2026-12-04T00:00:00Z'), currency: 'EUR', balance: -50 },
          statements: [
            {
              transactionDate: new Date(2026, 11, 4),
              valueDate: new Date(2026, 11, 5),
              currency: 'EUR',
              amount: -50,
              purpose: 'Buchhandlung',
              remoteName: 'Buchhandlung GmbH',
              reference: 'R-9',
            },
          ],
        }),
      );
    });

    const result: FintsStatement = await session.getStatements({
      account: { accountNumber: '4111', subaccount: null },
      from: '2026-12-01',
      to: '2026-12-05',
    });

    expect(onlyClient().getCreditCardStatements).toHaveBeenCalledWith(
      CARD,
      new Date('2026-12-01T00:00:00Z'),
      new Date('2026-12-05T00:00:00Z'),
    );
    expect(result.entries).toEqual([
      expect.objectContaining({
        booking_date: '2026-12-04',
        value_date: '2026-12-05',
        amount: -50,
        counterparty_name: 'Buchhandlung GmbH',
        purpose: 'Buchhandlung',
        bank_reference: 'R-9',
        pending: false,
      }),
    ]);
    expect(result.closingBalance).toEqual({ amount: -50, date: '2026-12-04' });
  });

  it('fetches a card the bank lists twice', async () => {
    fake.state.setup = (client: FakeClient): void => {
      client.getCreditCardStatements.mockResolvedValue(ok({ statements: [] }));
    };
    const info: BankingInformation = infoWithAccounts();
    const upd: NonNullable<BankingInformation['upd']> = {
      version: 1,
      usage: 0 as never,
      bankAccounts: [CHECKING, CARD, { ...CARD }],
    };
    const session: FintsSession = factory({
      login: login({ tanMethod: '902', bankingInformation: { ...info, upd } }),
      prompt: fakePrompt(),
      onBankAnswers,
    });

    const result: FintsStatement = await session.getStatements({
      account: { accountNumber: '4111', subaccount: null },
      from: null,
      to: '2026-12-05',
    });

    expect(result).toEqual({ entries: [], closingBalance: null });
    expect(onlyClient().getCreditCardStatements).toHaveBeenCalledOnce();
  });

  it('refuses an account the bank no longer lists', async () => {
    const session: FintsSession = sessionWith((): void => undefined);

    const error: FintsError = await rejection(
      session.getStatements({
        account: { accountNumber: '999', subaccount: null },
        from: null,
        to: '2026-12-03',
      }),
    );

    expect(error.code).toBe('bank-refused');
  });
});

describe('getBalance', () => {
  it('maps the HKSAL balance and tells the Depot apart by its sub-account', async () => {
    fake.state.setup = (client: FakeClient): void => {
      client.getAccountBalance.mockResolvedValue(
        ok({ balance: { date: new Date('2026-12-04T00:00:00Z'), currency: 'EUR', balance: 42.5 } }),
      );
    };
    const session: FintsSession = factory({
      login: login({ tanMethod: '902', bankingInformation: infoWithAccounts() }),
      prompt: fakePrompt(),
      onBankAnswers,
    });

    expect(await session.getBalance({ accountNumber: '1234567', subaccount: null })).toEqual({
      amount: 42.5,
      date: '2026-12-04',
    });
    expect(await session.getBalance({ accountNumber: '1234567', subaccount: '01' })).toBeNull();
    expect(onlyClient().getAccountBalance).toHaveBeenCalledWith(CHECKING);
  });
});

describe('read-only', () => {
  const source: string = readFileSync(join(__dirname, 'lib-fints-session.ts'), 'utf8');
  const clientTypes: string = readFileSync(
    join(__dirname, '../../node_modules/lib-fints/dist/types/client.d.ts'),
    'utf8',
  );
  const ALLOWED =
    /^(synchronize\w*|selectTanMethod|selectTanMedia|getAccountBalance\w*|getAccountStatements\w*|getCreditCardStatements\w*|can\w+)$/;

  it('names no FinTSClient method beyond dialogs, TANs, balances and statements', () => {
    const methods: string[] = [...clientTypes.matchAll(/^ {4}(\w+)\(/gm)]
      .map((match: RegExpExecArray) => match[1])
      .filter((method: string) => method !== 'constructor');
    expect(methods.length).toBeGreaterThan(10);

    const forbidden: string[] = methods.filter(
      (method: string) => !ALLOWED.test(method) && new RegExp(`\\b${method}\\b`).test(source),
    );

    expect(forbidden).toEqual([]);
  });

  it('names no transfer, order, standing order, debit or payment API', () => {
    expect(source).not.toMatch(/transfer|order|standing|debit|payment|sepa/i);
  });
});
