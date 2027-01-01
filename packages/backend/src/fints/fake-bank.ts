import type { TanMethodOption } from '@malva/shared/contracts/bank-connections';
import type { StatementBalance } from '../statements/statement';
import { FintsError } from './fints-session';
import type {
  BankMessage,
  FintsAccountRef,
  FintsBankAccount,
  FintsErrorCode,
  FintsLogin,
  FintsSession,
  FintsSessionFactory,
  FintsSessionParams,
  FintsStatement,
  FintsStatementRequest,
  FintsSynchronization,
  PendingChallenge,
  TanPrompt,
} from './fints-session';

/**
 * A scripted `FintsSession` double for the specs of the setup/sync service and the routes. Never
 * used at runtime.
 */

export type FakeBankOperation = 'synchronize' | 'getStatements' | 'getBalance';

/** A TAN the bank asks for during an operation. */
export interface FakeBankTan {
  readonly challenge: PendingChallenge;
  /**
   * Decoupled only: how often the session asks the bank before it reports the approval; each ask
   * goes through `prompt.request`. Default 1.
   */
  readonly polls?: number;
}

export interface FakeBankScript {
  readonly tanMethods: readonly TanMethodOption[];
  /** Listed once a TAN method is selected. */
  readonly accounts: readonly FintsBankAccount[];
  /** Per account key (`fakeBankKey`). */
  readonly statements?: Readonly<Record<string, FintsStatement>>;
  readonly balances?: Readonly<Record<string, StatementBalance | null>>;
  /**
   * What the bank says during an operation: reported with every response, so once at the start
   * (also when the operation fails) and again after each TAN or status poll.
   */
  readonly answers?: Readonly<Partial<Record<FakeBankOperation, readonly BankMessage[]>>>;
  /** Operations that ask for a TAN. */
  readonly tans?: Readonly<Partial<Record<FakeBankOperation, FakeBankTan>>>;
  /** Operations that fail with this code, before anything else (after the gate). */
  readonly failures?: Readonly<Partial<Record<FakeBankOperation, FintsErrorCode>>>;
  /** Operations that wait for this promise first, so a spec can hold them open. */
  readonly gates?: Readonly<Partial<Record<FakeBankOperation, Promise<void>>>>;
}

export interface FakeBankCall {
  /** Index into `FakeBankCalls.logins`: the session the call was made on. */
  readonly session: number;
  readonly operation: FakeBankOperation | 'selectTanMethod';
  /** The account key, or `<method>[/<medium>]` for `selectTanMethod`; else `null`. */
  readonly detail: string | null;
}

export interface FakeBankCalls {
  /** The login of every session created; contains the PIN, so never print it. */
  readonly logins: FintsLogin[];
  readonly operations: FakeBankCall[];
  /** Every typed TAN a session received, in order. */
  readonly tans: string[];
}

export interface FakeBank {
  readonly factory: FintsSessionFactory;
  readonly calls: FakeBankCalls;
}

/** The key a script uses for an account: `<account number>/<sub-account>`. */
export function fakeBankKey(account: FintsAccountRef): string {
  return `${account.accountNumber}/${account.subaccount ?? ''}`;
}

const BANKING_INFORMATION: unknown = { fake: 'banking-information' };

export function createFakeBank(script: FakeBankScript): FakeBank {
  const calls: FakeBankCalls = { logins: [], operations: [], tans: [] };
  const factory: FintsSessionFactory = (params: FintsSessionParams): FintsSession => {
    const session: number = calls.logins.length;
    calls.logins.push(params.login);
    return new FakeSession({ script, calls, session, params });
  };
  return { factory, calls };
}

interface FakeSessionInit {
  readonly script: FakeBankScript;
  readonly calls: FakeBankCalls;
  readonly session: number;
  readonly params: FintsSessionParams;
}

class FakeSession implements FintsSession {
  private tanMethod: string | null;

  constructor(private readonly init: FakeSessionInit) {
    this.tanMethod = init.params.login.tanMethod;
  }

  async synchronize(): Promise<FintsSynchronization> {
    await this.begin('synchronize', null);
    const { tanMethods } = this.init.script;
    if (this.tanMethod === null) {
      return { tanMethods, tanMethod: null, accounts: [], bankingInformation: BANKING_INFORMATION };
    }
    await this.askTan('synchronize');
    return {
      tanMethods,
      tanMethod: this.tanMethod,
      accounts: this.init.script.accounts,
      bankingInformation: BANKING_INFORMATION,
    };
  }

  selectTanMethod(tanMethod: string, tanMedium: string | null): void {
    this.record('selectTanMethod', tanMedium === null ? tanMethod : `${tanMethod}/${tanMedium}`);
    const option: TanMethodOption | undefined = this.init.script.tanMethods.find(
      (candidate: TanMethodOption): boolean => candidate.id === tanMethod,
    );
    if (option === undefined) throw new Error(`The fake bank has no TAN method ${tanMethod}`);
    if (!option.supported) {
      throw new FintsError('unsupported-tan-method', `TAN method ${tanMethod} is not supported`);
    }
    this.tanMethod = tanMethod;
  }

  async getStatements(request: FintsStatementRequest): Promise<FintsStatement> {
    const key: string = fakeBankKey(request.account);
    await this.begin('getStatements', key);
    await this.askTan('getStatements');
    return requireScripted(this.init.script.statements, key, 'statements');
  }

  async getBalance(account: FintsAccountRef): Promise<StatementBalance | null> {
    const key: string = fakeBankKey(account);
    await this.begin('getBalance', key);
    await this.askTan('getBalance');
    return requireScripted(this.init.script.balances, key, 'balance');
  }

  bankingInformation(): unknown {
    return BANKING_INFORMATION;
  }

  private record(operation: FakeBankCall['operation'], detail: string | null): void {
    this.init.calls.operations.push({ session: this.init.session, operation, detail });
  }

  /** Records the call, waits for its gate, then fails if the script says so. */
  private async begin(operation: FakeBankOperation, detail: string | null): Promise<void> {
    this.record(operation, detail);
    const gate: Promise<void> | undefined = this.init.script.gates?.[operation];
    if (gate !== undefined) await gate;
    this.report(operation);
    const failure: FintsErrorCode | undefined = this.init.script.failures?.[operation];
    if (failure !== undefined) throw new FintsError(failure, `The fake bank failed ${operation}`);
  }

  private report(operation: FakeBankOperation): void {
    const answers: readonly BankMessage[] | undefined = this.init.script.answers?.[operation];
    if (answers !== undefined) this.init.params.onBankAnswers(answers);
  }

  private async askTan(operation: FakeBankOperation): Promise<void> {
    const tan: FakeBankTan | undefined = this.init.script.tans?.[operation];
    if (tan === undefined) return;
    const prompt: TanPrompt = this.init.params.prompt;
    let accepted: boolean = false;
    try {
      if (tan.challenge.kind === 'decoupled') {
        for (let poll = 0; poll < (tan.polls ?? 1); poll += 1) {
          await prompt.request(tan.challenge);
          this.report(operation);
        }
        accepted = true;
        return;
      }
      const answer: string | undefined = await prompt.request(tan.challenge);
      if (answer === undefined) throw new Error('A typed TAN resolved without a TAN');
      this.init.calls.tans.push(answer);
      this.report(operation);
      accepted = true;
    } finally {
      prompt.settled(accepted);
    }
  }
}

function requireScripted<T>(
  scripted: Readonly<Record<string, T>> | undefined,
  key: string,
  what: string,
): T {
  const value: T | undefined = scripted?.[key];
  if (value === undefined) throw new Error(`The fake bank script has no ${what} for ${key}`);
  return value;
}
