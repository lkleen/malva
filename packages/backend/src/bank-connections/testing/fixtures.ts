import { randomBytes } from 'node:crypto';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { TanMethodOption } from '@malva/shared/contracts/bank-connections';
import { CredentialCrypto } from '../../db/credential-crypto';
import { runWithUserContext } from '../../db/database';
import type { Db } from '../../db/database';
import { createTestDb } from '../../db/test-db';
import { createFakeBank } from '../../fints/fake-bank';
import type { FakeBank, FakeBankScript } from '../../fints/fake-bank';
import type {
  FintsBankAccount,
  FintsSession,
  FintsSessionFactory,
  FintsSessionParams,
  FintsStatementRequest,
} from '../../fints/fints-session';
import { PendingTanRegistry, TAN_TIMEOUT_MS } from '../../fints/pending-tan-registry';
import { PostgresAccountRepository } from '../../repositories/account';
import { PostgresBankConnectionRepository } from '../../repositories/bank-connection';
import { PostgresSyncRunRepository } from '../../repositories/sync-run';
import type { StatementEntry } from '../../statements/statement';
import { ConnectionService } from '../connection-service';
import { SetupService } from '../setup-service';
import { SyncService } from '../sync-service';
import type { StoredBankingInformation } from '../banking-information';

/** Fixtures of the bank-connection service specs: a fake bank, PGlite and the three services. */

export const USER = 'alice@example.com';
export const OTHER_USER = 'bob@example.com';
export const PIN = '12345';
export const TODAY = '2026-12-21';

export const PHOTO_TAN: TanMethodOption = {
  id: '902',
  name: 'photoTAN',
  decoupled: false,
  media: [],
  media_required: false,
  supported: true,
};
export const PUSH_TAN: TanMethodOption = {
  id: '921',
  name: 'pushTAN',
  decoupled: true,
  media: ['Phone'],
  media_required: true,
  supported: true,
};
export const CHIP_TAN: TanMethodOption = {
  id: '910',
  name: 'chipTAN flicker',
  decoupled: false,
  media: [],
  media_required: false,
  supported: false,
};
export const TAN_METHODS: readonly TanMethodOption[] = [PHOTO_TAN, PUSH_TAN, CHIP_TAN];

export const CHECKING: FintsBankAccount = {
  accountNumber: '1234567',
  subaccount: '00',
  iban: 'DE02120300000000202051',
  bic: 'BYLADEM1001',
  name: 'Girokonto',
  holderName: 'Alice Example',
  currency: 'EUR',
  kind: 'other',
  syncable: true,
};
export const VISA: FintsBankAccount = {
  accountNumber: '4871780012345678',
  subaccount: null,
  iban: null,
  bic: null,
  name: 'Visa-Karte',
  holderName: 'Alice Example',
  currency: 'EUR',
  kind: 'other',
  syncable: true,
};
export const DEPOT: FintsBankAccount = {
  accountNumber: '1234567',
  subaccount: '01',
  iban: null,
  bic: null,
  name: 'Depot',
  holderName: 'Alice Example',
  currency: 'EUR',
  kind: 'other',
  syncable: false,
};
/** As comdirect reports them: the Visa card twice. */
export const BANK_ACCOUNTS: readonly FintsBankAccount[] = [CHECKING, VISA, VISA, DEPOT];

export const CHECKING_KEY = '1234567/00';
export const VISA_KEY = '4871780012345678/';
export const DEPOT_KEY = '1234567/01';

export function entry(params: {
  readonly date: string;
  readonly amount: number;
  readonly reference: string | null;
}): StatementEntry {
  return {
    booking_date: params.date,
    value_date: params.date,
    amount: params.amount,
    balance: null,
    counterparty_name: 'Shop',
    counterparty_name2: null,
    counterparty_account: null,
    counterparty_bank_code: null,
    purpose: 'Purchase',
    booking_text: null,
    transaction_code: null,
    end_to_end_id: null,
    purpose_code: null,
    customer_reference: null,
    mandate_id: null,
    creditor_id: null,
    pending: false,
    bank_reference: params.reference,
  };
}

/** A script where both syncable accounts have one booking and a balance. */
export function bankScript(overrides: Partial<FakeBankScript> = {}): FakeBankScript {
  return {
    tanMethods: TAN_METHODS,
    accounts: BANK_ACCOUNTS,
    statements: {
      [CHECKING_KEY]: {
        entries: [entry({ date: '2026-12-18', amount: -12.5, reference: 'REF-1' })],
        closingBalance: { amount: 1000, date: '2026-12-18' },
      },
      [VISA_KEY]: {
        entries: [entry({ date: '2026-12-19', amount: -30, reference: null })],
        closingBalance: null,
      },
    },
    balances: {
      [CHECKING_KEY]: { amount: 987.5, date: TODAY },
      [VISA_KEY]: null,
    },
    ...overrides,
  };
}

export const STORED_INFORMATION: StoredBankingInformation = {
  bpd: { fake: 'banking-information' },
  tanMethods: TAN_METHODS,
  accounts: [CHECKING, VISA, DEPOT],
};

export const MALVA_ACCOUNT: Omit<AccountRow, 'id'> = {
  holder_name: 'Alice Example',
  label: 'Giro',
  account_number: '1234567',
  iban: 'DE02 1203 0000 0000 2020 51',
  bic: null,
  currency: 'EUR',
  balance: null,
  balance_date: null,
  category: null,
  type: 'checking',
  bank_connection_id: null,
  bank_account_number: null,
  bank_subaccount: null,
};

export interface Harness {
  readonly db: Db;
  readonly bank: FakeBank;
  /** Every statement request the sessions got. */
  readonly requests: FintsStatementRequest[];
  readonly registry: PendingTanRegistry;
  readonly crypto: CredentialCrypto;
  readonly accounts: PostgresAccountRepository;
  readonly bankConnections: PostgresBankConnectionRepository;
  readonly syncRuns: PostgresSyncRunRepository;
  readonly sync: SyncService;
  readonly setup: SetupService;
  readonly connections: ConnectionService;
  /** Runs `fn` in `USER`'s context on the harness database. */
  run<T>(fn: () => Promise<T> | T): Promise<T>;
  /** Runs `fn` as `user` (`null`: scheduled work) on the harness database. */
  runAs<T>(user: string | null, fn: () => Promise<T> | T): Promise<T>;
}

/** Records statement requests; the session's other methods go to the fake as they are. */
function recording(
  factory: FintsSessionFactory,
  requests: FintsStatementRequest[],
): FintsSessionFactory {
  return (params: FintsSessionParams): FintsSession => {
    const session: FintsSession = factory(params);
    const getStatements: FintsSession['getStatements'] = session.getStatements.bind(session);
    session.getStatements = (
      request: FintsStatementRequest,
    ): ReturnType<FintsSession['getStatements']> => {
      requests.push(request);
      return getStatements(request);
    };
    return session;
  };
}

export async function createHarness(script: FakeBankScript): Promise<Harness> {
  const db: Db = await createTestDb();
  const bank: FakeBank = createFakeBank(script);
  const requests: FintsStatementRequest[] = [];
  const sessions: FintsSessionFactory = recording(bank.factory, requests);
  const registry: PendingTanRegistry = new PendingTanRegistry(TAN_TIMEOUT_MS);
  const crypto: CredentialCrypto = new CredentialCrypto(randomBytes(32));
  const accounts: PostgresAccountRepository = new PostgresAccountRepository();
  const bankConnections: PostgresBankConnectionRepository = new PostgresBankConnectionRepository();
  const syncRuns: PostgresSyncRunRepository = new PostgresSyncRunRepository();
  const sync: SyncService = new SyncService({
    dataSource: 'local',
    sessions,
    registry,
    crypto,
    bankConnections,
    syncRuns,
    now: (): Date => new Date(`${TODAY}T12:00:00`),
  });
  const setup: SetupService = new SetupService({
    dataSource: 'local',
    sessions,
    registry,
    crypto,
    accounts,
    bankConnections,
    sync,
  });
  const connections: ConnectionService = new ConnectionService({
    dataSource: 'local',
    crypto,
    accounts,
    bankConnections,
    sync,
  });
  const runAs = <T>(user: string | null, fn: () => Promise<T> | T): Promise<T> =>
    runWithUserContext({ user, database: db }, async (): Promise<T> => fn());
  return {
    db,
    bank,
    requests,
    registry,
    crypto,
    accounts,
    bankConnections,
    syncRuns,
    sync,
    setup,
    connections,
    run: <T>(fn: () => Promise<T> | T): Promise<T> => runAs(USER, fn),
    runAs,
  };
}

/** Creates a connection with the stored banking information, checking and Visa linked. */
export async function seedConnection(
  harness: Harness,
  options: { readonly pin: boolean } = { pin: true },
): Promise<{ connectionId: number; checkingId: number; visaId: number }> {
  return harness.run(async () => {
    const connectionId: number = await harness.bankConnections.create({
      bank_code: '12030000',
      bank_name: 'Testbank',
      server_url: 'https://fints.example.com/',
      login_name: 'alice',
      customer_id: null,
      tan_method: PHOTO_TAN.id,
      tan_medium: null,
      banking_information: STORED_INFORMATION,
      pin: options.pin ? harness.crypto.encrypt(PIN) : null,
    });
    const link = (account: FintsBankAccount, label: string): Promise<number> =>
      harness.bankConnections.createLinkedAccount({
        connectionId,
        holderName: account.holderName,
        label,
        accountNumber: account.accountNumber,
        iban: account.iban,
        bic: account.bic,
        currency: account.currency,
        type: null,
        bankAccountNumber: account.accountNumber,
        bankSubaccount: account.subaccount,
      });
    const checkingId: number = await link(CHECKING, 'Giro');
    const visaId: number = await link(VISA, 'Visa');
    return { connectionId, checkingId, visaId };
  });
}

/** A promise a spec resolves to let a gated fake-bank operation go on. */
export function gate(): { promise: Promise<void>; open: () => void } {
  let open: () => void = (): void => {
    throw new Error('The gate is not ready');
  };
  const promise: Promise<void> = new Promise<void>((resolve: () => void): void => {
    open = resolve;
  });
  return { promise, open };
}
