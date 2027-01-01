import type { AccountRow } from '@malva/shared/contracts/accounts';
import type {
  BankAccountLinkRequest,
  BankAccountProposal,
  BankConnectionErrorCode,
  BankConnectionSetupCompleteRequest,
  BankConnectionSetupCompleteResponse,
  BankConnectionSetupStartRequest,
  BankConnectionSetupState,
  TanAnswerRequest,
  TanChallenge,
  TanMethodChoiceRequest,
  TanMethodOption,
} from '@malva/shared/contracts/bank-connections';
import type { DataSource } from '../config/config';
import type { CredentialCrypto } from '../db/credential-crypto';
import { getDb, inTransaction } from '../db/database';
import type { Db } from '../db/database';
import { FintsError, loggableDetails } from '../fints/fints-session';
import type {
  FintsBankAccount,
  FintsSession,
  FintsSessionFactory,
  FintsSynchronization,
} from '../fints/fints-session';
import type { PendingTanRegistry, TanAnswerResult } from '../fints/pending-tan-registry';
import { getLogger } from '../logging/logger';
import { currentTraceId } from '../logging/trace-context';
import type { AccountRepository } from '../repositories/account';
import type { BankConnectionRepository } from '../repositories/bank-connection';
import { applyLinks } from './account-links';
import {
  bankAccountKey,
  buildProposals,
  dedupeBankAccounts,
  isSameBankAccount,
} from './account-proposals';
import { BankConnectionServiceError } from './bank-connection-error';
import type { StoredBankingInformation } from './banking-information';
import { lockAccountTables, whileWriting } from './connection-writes';
import type { SyncService } from './sync-service';

/** A setup is dropped (PIN included) this long after the user's last step. */
export const SETUP_EXPIRY_MS: number = 15 * 60 * 1000;

export interface SetupServiceDeps {
  readonly dataSource: DataSource;
  readonly sessions: FintsSessionFactory;
  /** Shared with the sync service; a setup's challenge is under `<user>:setup`. */
  readonly registry: PendingTanRegistry;
  readonly crypto: CredentialCrypto;
  readonly accounts: Pick<AccountRepository, 'list'>;
  readonly bankConnections: Pick<
    BankConnectionRepository,
    'create' | 'updateSettings' | 'unlinkAccounts' | 'linkAccount' | 'createLinkedAccount'
  >;
  readonly sync: Pick<SyncService, 'syncNow'>;
}

/** Where a setup stands between two bank dialogs. */
type SetupPhase =
  | { readonly step: 'connecting' }
  | { readonly step: 'tan-method' }
  | {
      readonly step: 'accounts';
      /** Deduplicated (decision 6). */
      readonly accounts: readonly FintsBankAccount[];
      /** Matched against Malva's accounts when the dialog ended. */
      readonly proposals: readonly BankAccountProposal[];
      /** The ids of Malva's accounts the proposals were matched against. */
      readonly knownAccountIds: ReadonlySet<number>;
      /** The database these ids belong to. */
      readonly database: Db;
    }
  | {
      readonly step: 'failed';
      readonly error: BankConnectionErrorCode;
      readonly traceId: string | null;
    };

/** One user's setup, in memory only. */
interface Setup {
  readonly user: string;
  readonly request: BankConnectionSetupStartRequest;
  readonly session: FintsSession;
  phase: SetupPhase;
  /** A bank dialog (or the final write) is running; every other step answers `busy`. */
  running: boolean;
  tanMethods: readonly TanMethodOption[];
  tanMethod: TanMethodChoiceRequest | null;
  expiry: NodeJS.Timeout;
}

function setupKey(user: string): string {
  return `${user}:setup`;
}

function errorCodeOf(error: unknown): BankConnectionErrorCode {
  if (error instanceof FintsError) return error.code;
  if (error instanceof BankConnectionServiceError) return error.code;
  return 'internal';
}

/**
 * The "add bank connection" wizard's backend: one setup per user, in memory, through the steps
 * login → TAN method → (TAN) → accounts → complete. Each bank dialog runs in the background; every
 * step answers the setup's state, which the wizard polls while it is `connecting`.
 *
 * Every step checks the setup's state and marks it running in one synchronous turn, so two steps
 * posted at once cannot both pass (the second gets `busy` or `wrong-step`). A background dialog
 * only writes to its own setup object: once the setup was cancelled, expired or replaced, its
 * result is dropped. The PIN lives in the setup object only and goes with it.
 */
export class SetupService {
  private readonly setups: Map<string, Setup> = new Map<string, Setup>();

  constructor(private readonly deps: SetupServiceDeps) {}

  /**
   * Starts a setup (replacing an idle one of the user) and the first dialog, which lists the TAN
   * methods.
   *
   * @throws BankConnectionServiceError `demo-mode`, `busy` while a dialog of the user's setup runs.
   * @throws FintsError `fints-unavailable` when this build cannot talk FinTS.
   */
  start(user: string, request: BankConnectionSetupStartRequest): BankConnectionSetupState {
    this.refuseDemo();
    const previous: Setup | undefined = this.setups.get(user);
    if (previous?.running) {
      throw new BankConnectionServiceError('busy', 'A bank dialog of the setup is running');
    }
    if (previous !== undefined) this.drop(previous);
    const session: FintsSession = this.deps.sessions({
      login: {
        bankCode: request.bank_code,
        serverUrl: request.server_url,
        loginName: request.login_name,
        customerId: request.customer_id,
        pin: request.pin,
        tanMethod: null,
        tanMedium: null,
        bankingInformation: null,
      },
      prompt: this.deps.registry.createPrompt(setupKey(user)),
      // The wizard shows no bank messages.
      onBankAnswers: (): void => undefined,
    });
    const setup: Setup = {
      user,
      request,
      session,
      phase: { step: 'connecting' },
      running: true,
      tanMethods: [],
      tanMethod: null,
      expiry: this.expiryTimer(user),
    };
    this.setups.set(user, setup);
    this.inBackground(setup, async (): Promise<SetupPhase> => {
      const result: FintsSynchronization = await session.synchronize();
      setup.tanMethods = result.tanMethods;
      return { step: 'tan-method' };
    });
    return this.describe(setup);
  }

  /** @throws BankConnectionServiceError `demo-mode`, `no-setup`. */
  state(user: string): BankConnectionSetupState {
    return this.describe(this.requireSetup(user));
  }

  /**
   * Selects the TAN method and starts the dialog that lists the accounts (it may ask for a TAN).
   *
   * @throws BankConnectionServiceError `no-setup`, `busy`, `wrong-step`, `unsupported-tan-method`
   *   for a method the bank did not offer or without a required medium.
   * @throws FintsError `unsupported-tan-method` for a method Malva cannot show; the setup stays at
   *   the TAN method step.
   */
  chooseTanMethod(user: string, request: TanMethodChoiceRequest): BankConnectionSetupState {
    const setup: Setup = this.requireIdleAt(user, 'tan-method');
    const option: TanMethodOption | undefined = setup.tanMethods.find(
      (candidate: TanMethodOption): boolean => candidate.id === request.tan_method,
    );
    if (option === undefined) {
      throw new BankConnectionServiceError(
        'unsupported-tan-method',
        `The bank offers no TAN method ${request.tan_method}`,
      );
    }
    if (option.media_required && request.tan_medium === null) {
      throw new BankConnectionServiceError(
        'unsupported-tan-method',
        `TAN method ${request.tan_method} needs a TAN medium`,
      );
    }
    setup.session.selectTanMethod(request.tan_method, request.tan_medium);
    setup.tanMethod = request;
    this.touch(setup);
    this.inBackground(setup, async (): Promise<SetupPhase> => {
      const result: FintsSynchronization = await setup.session.synchronize();
      const accounts: FintsBankAccount[] = dedupeBankAccounts(result.accounts);
      const malvaAccounts: AccountRow[] = await this.deps.accounts.list();
      return {
        step: 'accounts',
        accounts,
        proposals: buildProposals({ accounts, malvaAccounts, connectionId: null }),
        database: getDb(),
        knownAccountIds: new Set<number>(malvaAccounts.map((row: AccountRow): number => row.id)),
      };
    });
    return this.describe(setup);
  }

  /**
   * Answers the running dialog's TAN challenge (`tan` omitted for a decoupled one).
   *
   * @throws BankConnectionServiceError `no-setup`, `no-challenge` (also for a missing typed TAN).
   */
  answerTan(user: string, request: TanAnswerRequest): BankConnectionSetupState {
    const setup: Setup = this.requireSetup(user);
    const result: TanAnswerResult = this.deps.registry.answer(setupKey(user), request.tan);
    if (result === 'no-challenge') {
      throw new BankConnectionServiceError('no-challenge', 'The setup does not wait for a TAN');
    }
    if (result === 'tan-required') {
      throw new BankConnectionServiceError('no-challenge', 'The challenge needs a typed TAN');
    }
    this.touch(setup);
    return this.describe(setup);
  }

  /**
   * Stores the connection, its new accounts and links in one transaction (the PIN encrypted only
   * with `store_pin`), ends the setup and starts the first sync.
   *
   * @throws BankConnectionServiceError `no-setup`, `busy`, `wrong-step`, `pin-required`
   *   (automatic sync without storing the PIN), the link errors of `applyLinks` (the setup stays at
   *   the accounts step), `conflict` when a new account was created meanwhile by someone else or the
   *   database was replaced (start the setup again), `busy` while the database is being reconfigured.
   */
  async complete(
    user: string,
    request: BankConnectionSetupCompleteRequest,
  ): Promise<BankConnectionSetupCompleteResponse> {
    const setup: Setup = this.requireIdleAt(user, 'accounts');
    if (setup.phase.step !== 'accounts') throw new Error('requireIdleAt checked the step');
    const accounts: readonly FintsBankAccount[] = setup.phase.accounts;
    const knownAccountIds: ReadonlySet<number> = setup.phase.knownAccountIds;
    const tanMethod: TanMethodChoiceRequest | null = setup.tanMethod;
    if (tanMethod === null) throw new Error('A setup at the accounts step has a TAN method');
    if (request.sync_interval !== 'off' && !request.store_pin) {
      throw new BankConnectionServiceError(
        'pin-required',
        'Automatic sync needs the PIN to be stored',
      );
    }
    if (setup.phase.database !== getDb()) {
      throw new BankConnectionServiceError(
        'conflict',
        'The database was replaced since the accounts were matched',
      );
    }
    setup.running = true;
    this.touch(setup);
    let connectionId: number;
    try {
      connectionId = await whileWriting(() =>
        this.write(setup, { request, accounts, knownAccountIds, tanMethod }),
      );
    } catch (error: unknown) {
      setup.running = false;
      throw error;
    }
    const pin: string = setup.request.pin;
    this.drop(setup);
    try {
      await this.deps.sync.syncNow({
        connectionId,
        pin,
        trigger: 'setup',
        firstSync: request.first_sync,
      });
    } catch (error: unknown) {
      // The connection is stored; the user can sync it from the Accounts view.
      if (error instanceof BankConnectionServiceError) {
        getLogger().warn({ connectionId, code: error.code }, 'The first sync did not start');
      } else {
        getLogger().error({ connectionId, err: error }, 'The first sync did not start');
      }
    }
    return { connection_id: connectionId };
  }

  /** Drops the user's setup (a running dialog's TAN challenge is cancelled); idempotent. */
  cancel(user: string): void {
    this.refuseDemo();
    const setup: Setup | undefined = this.setups.get(user);
    if (setup !== undefined) this.drop(setup);
  }

  private async write(
    setup: Setup,
    params: {
      readonly request: BankConnectionSetupCompleteRequest;
      readonly accounts: readonly FintsBankAccount[];
      readonly knownAccountIds: ReadonlySet<number>;
      readonly tanMethod: TanMethodChoiceRequest;
    },
  ): Promise<number> {
    const { request, accounts, tanMethod } = params;
    const start: BankConnectionSetupStartRequest = setup.request;
    const bankingInformation: StoredBankingInformation = {
      bpd: setup.session.bankingInformation(),
      tanMethods: setup.tanMethods,
      accounts,
    };
    return inTransaction(async (): Promise<number> => {
      await lockAccountTables();
      await this.refuseAccountsCreatedMeanwhile(params);
      const connectionId: number = await this.deps.bankConnections.create({
        bank_code: start.bank_code,
        bank_name: start.bank_name,
        server_url: start.server_url,
        login_name: start.login_name,
        customer_id: start.customer_id,
        tan_method: tanMethod.tan_method,
        tan_medium: tanMethod.tan_medium,
        banking_information: bankingInformation,
        pin: request.store_pin ? this.deps.crypto.encrypt(start.pin) : null,
      });
      await applyLinks(this.deps, { connectionId, bankAccounts: accounts, links: request.links });
      if (request.sync_interval !== 'off') {
        await this.setInterval(connectionId, { request, tanMethod });
      }
      return connectionId;
    });
  }

  /**
   * Throws `conflict` when `links` asks for a new account that Malva got since the proposals were
   * made: another user completed a setup of the same bank, or imported its statements. Creating it
   * again would keep the same bank account twice. Runs under the account tables' lock.
   */
  private async refuseAccountsCreatedMeanwhile(params: {
    readonly request: BankConnectionSetupCompleteRequest;
    readonly accounts: readonly FintsBankAccount[];
    readonly knownAccountIds: ReadonlySet<number>;
  }): Promise<void> {
    const newKeys: Set<string> = new Set<string>(
      params.request.links
        .filter((link: BankAccountLinkRequest): boolean => link.target.kind === 'new')
        .map((link: BankAccountLinkRequest): string => link.key),
    );
    const createdMeanwhile: AccountRow[] = (await this.deps.accounts.list()).filter(
      (row: AccountRow): boolean => !params.knownAccountIds.has(row.id),
    );
    for (const account of params.accounts) {
      if (!newKeys.has(bankAccountKey(account))) continue;
      const existing: AccountRow | undefined = createdMeanwhile.find((row: AccountRow): boolean =>
        isSameBankAccount(account, row),
      );
      if (existing !== undefined) {
        throw new BankConnectionServiceError(
          'conflict',
          `Account ${existing.id} was created for the same bank account meanwhile`,
        );
      }
    }
  }

  /** `create` stores `off`; the interval needs the PIN, which is stored by now. */
  private async setInterval(
    connectionId: number,
    params: {
      readonly request: BankConnectionSetupCompleteRequest;
      readonly tanMethod: TanMethodChoiceRequest;
    },
  ): Promise<void> {
    const settings: { tan_method: string; tan_medium: string | null } = {
      tan_method: params.tanMethod.tan_method,
      tan_medium: params.tanMethod.tan_medium,
    };
    const result: string = await this.deps.bankConnections.updateSettings(connectionId, {
      expected: { sync_interval: 'off', ...settings },
      next: { sync_interval: params.request.sync_interval, ...settings },
    });
    if (result !== 'updated') throw new Error(`Setting the new connection's interval: ${result}`);
  }

  /**
   * Runs one bank dialog of `setup` in the background. Its result becomes the setup's phase only
   * while the setup is still the user's current one; a failure becomes `failed` with its code.
   */
  private inBackground(setup: Setup, dialog: () => Promise<SetupPhase>): void {
    setup.running = true;
    setup.phase = { step: 'connecting' };
    dialog()
      .catch((error: unknown): SetupPhase => {
        const code: BankConnectionErrorCode = errorCodeOf(error);
        if (!(error instanceof FintsError)) {
          getLogger().error({ err: error }, 'A bank connection setup failed');
        } else {
          // Only the code: a bank's message may quote personal data.
          getLogger().warn({ code, ...loggableDetails(error) }, 'A bank connection setup failed');
        }
        // The dialog runs in the context of the request that started it.
        return { step: 'failed', error: code, traceId: currentTraceId() ?? null };
      })
      .then((phase: SetupPhase): void => {
        if (this.setups.get(setup.user) !== setup) return;
        setup.phase = phase;
        setup.running = false;
        this.touch(setup);
      })
      .catch((error: unknown): void => {
        // Top level of the background dialog.
        getLogger().error({ err: error }, 'A bank connection setup could not be updated');
      });
  }

  private describe(setup: Setup): BankConnectionSetupState {
    if (setup.running) {
      const challenge: TanChallenge | null = this.deps.registry.challenge(setupKey(setup.user));
      return challenge === null ? { step: 'connecting' } : { step: 'tan', challenge };
    }
    const phase: SetupPhase = setup.phase;
    switch (phase.step) {
      case 'connecting':
        throw new Error('An idle setup is never connecting');
      case 'tan-method':
        return { step: 'tan-method', tan_methods: setup.tanMethods };
      case 'failed':
        return { step: 'failed', error: phase.error, trace_id: phase.traceId };
      case 'accounts':
        return { step: 'accounts', accounts: phase.proposals };
    }
  }

  private requireSetup(user: string): Setup {
    this.refuseDemo();
    const setup: Setup | undefined = this.setups.get(user);
    if (setup === undefined) {
      throw new BankConnectionServiceError('no-setup', 'There is no bank connection setup');
    }
    return setup;
  }

  /** The setup, idle and at `step`; checked synchronously, before the caller marks it running. */
  private requireIdleAt(user: string, step: 'tan-method' | 'accounts'): Setup {
    const setup: Setup = this.requireSetup(user);
    if (setup.running) {
      throw new BankConnectionServiceError('busy', 'A bank dialog of the setup is running');
    }
    if (setup.phase.step !== step) {
      throw new BankConnectionServiceError('wrong-step', `The setup is not at the ${step} step`);
    }
    return setup;
  }

  private expiryTimer(user: string): NodeJS.Timeout {
    const timer: NodeJS.Timeout = setTimeout((): void => {
      const setup: Setup | undefined = this.setups.get(user);
      if (setup !== undefined && setup.expiry === timer) this.drop(setup);
    }, SETUP_EXPIRY_MS);
    timer.unref();
    return timer;
  }

  /** The user acted: the setup expires `SETUP_EXPIRY_MS` from now. */
  private touch(setup: Setup): void {
    if (this.setups.get(setup.user) !== setup) return;
    clearTimeout(setup.expiry);
    setup.expiry = this.expiryTimer(setup.user);
  }

  /** Forgets the setup and its PIN; a dialog waiting for a TAN fails with `tan-expired`. */
  private drop(setup: Setup): void {
    clearTimeout(setup.expiry);
    if (this.setups.get(setup.user) === setup) this.setups.delete(setup.user);
    this.deps.registry.cancel(setupKey(setup.user));
  }

  private refuseDemo(): void {
    if (this.deps.dataSource === 'demo') {
      throw new BankConnectionServiceError('demo-mode', 'The demo data has no bank connections');
    }
  }
}
