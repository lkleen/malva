import type {
  BankConnection,
  BankConnectionPauseReason,
  ConnectionSyncState,
  FirstSyncDepth,
  SyncMessage,
  SyncRun,
  SyncRunStatus,
  SyncRunTrigger,
  TanAnswerRequest,
} from '@malva/shared/contracts/bank-connections';
import type { DataSource } from '../config/config';
import type { CredentialCrypto, EncryptedSecret } from '../db/credential-crypto';
import { BusyError, whileBusy } from '../db/activity';
import { getDb, inTransaction } from '../db/database';
import { FintsError, loggableDetails, TanRequiredError } from '../fints/fints-session';
import type {
  BankMessage,
  FintsAccountRef,
  FintsErrorCode,
  FintsBankAccount,
  FintsSession,
  FintsSessionFactory,
  FintsStatement,
  TanPrompt,
} from '../fints/fints-session';
import type { PendingTanRegistry, TanAnswerResult } from '../fints/pending-tan-registry';
import { getLogger } from '../logging/logger';
import { currentTraceId } from '../logging/trace-context';
import type { BankConnectionRepository, LinkedBankAccount } from '../repositories/bank-connection';
import type { SyncRunRepository } from '../repositories/sync-run';
import type { StatementBalance } from '../statements/statement';
import type { ParsedStatement } from '../statements/statement';
import { mergeStatement } from '../statements/statement-merge';
import type { MergeCounts } from '../statements/statement-merge';
import { BankConnectionServiceError } from './bank-connection-error';
import { readBankingInformation } from './banking-information';
import type { StoredBankingInformation } from './banking-information';
import { lockAccountTables, reconfiguringError } from './connection-writes';
import { reportingPrompt, SyncLog } from './sync-log';
import type { RunLog } from './sync-log';

/** Days fetched again before an account's newest booked transaction, for late bookings. */
export const OVERLAP_DAYS = 10;
/** Runs kept per connection. */
export const KEPT_RUNS = 50;

export interface SyncServiceDeps {
  readonly dataSource: DataSource;
  readonly sessions: FintsSessionFactory;
  /** Shared with the setup service; a run's challenge is under `runKey(target)`. */
  readonly registry: PendingTanRegistry;
  /** Decrypts the stored PIN (`CREDENTIALS_KEY`). */
  readonly crypto: CredentialCrypto;
  readonly bankConnections: Pick<
    BankConnectionRepository,
    | 'get'
    | 'getPin'
    | 'getBankingInformation'
    | 'setBankingInformation'
    | 'setPaused'
    | 'lockForUpdate'
    | 'linkedAccounts'
  >;
  readonly syncRuns: Pick<SyncRunRepository, 'start' | 'finish' | 'listRecent' | 'prune'>;
  /** The clock; `() => new Date()` in production. */
  readonly now: () => Date;
}

interface SyncTarget {
  readonly connectionId: number;
}

/**
 * `POST /:id/sync` ("Sync now", `manual`) and the setup's first sync (`setup`, with its depth).
 * `pin`: the PIN typed for this run; required when none is stored, preferred when one is.
 */
export type SyncNowParams = SyncTarget & { readonly pin?: string } & (
    | { readonly trigger: 'manual' }
    | { readonly trigger: 'setup'; readonly firstSync: FirstSyncDepth }
  );

interface RunRequest extends SyncTarget {
  readonly pin: string | null;
  readonly trigger: SyncRunTrigger;
  /** Only for `setup`. */
  readonly firstSync: FirstSyncDepth | null;
}

/** A run that has its row: what it works with. */
interface RunContext {
  readonly request: RunRequest;
  readonly runId: number;
  readonly connection: BankConnection;
  /** In memory for this run only; never stored, logged or put in an error. */
  readonly pin: string;
  /** The stored PIN when the run began, still encrypted; `null` when none was stored. */
  readonly storedPin: EncryptedSecret | null;
  readonly stored: StoredBankingInformation;
}

/** A sync that holds its connection's slot; `done` settles (never rejects) when it has ended. */
interface ActiveRun {
  runId: number | null;
  done: Promise<void>;
}

/** Why a run failed, as the run row and its last message record it. */
type FailureCode = FintsErrorCode | 'internal' | 'tan-required';

/** What one account's fetch brought, before anything is stored. */
interface FetchedAccount {
  readonly link: LinkedBankAccount;
  readonly bankAccount: FintsBankAccount;
  readonly from: string | null;
  readonly to: string;
  readonly statement: FintsStatement;
  readonly balance: StatementBalance | null;
}

/**
 * The registry key (and slot key) of a connection's sync. The connection only: whoever starts a run
 * holds the slot for everyone, and any user who may sync can read its state and answer its TAN.
 */
export function runKey(target: SyncTarget): string {
  return `run:${target.connectionId}`;
}

/** A scheduled run has nobody to answer a TAN: the session fails, the connection gets paused. */
const UNATTENDED_PROMPT: TanPrompt = {
  request: (): Promise<string | undefined> => Promise.reject(new TanRequiredError()),
  settled: (): void => {
    // Nothing was registered.
  },
};

/** The local date `YYYY-MM-DD` of `date`. */
export function localDate(date: Date): string {
  const month: string = String(date.getMonth() + 1).padStart(2, '0');
  const day: string = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** The first day to fetch, and how many days before the newest booked transaction it lies. */
interface WindowStart {
  /** `null` = all the bank has. */
  readonly from: string | null;
  readonly overlapDays: number;
}

function addDays(isoDate: string, days: number): string {
  const date: Date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Whether both are the same stored value; every encryption has its own IV. */
function isSameSecret(a: EncryptedSecret, b: EncryptedSecret | null): boolean {
  return b !== null && a.iv.equals(b.iv) && a.ciphertext.equals(b.ciphertext);
}

function ref(account: FintsBankAccount): FintsAccountRef {
  return { accountNumber: account.accountNumber, subaccount: account.subaccount };
}

/** A promise with its resolve/reject at hand, and whether it settled. */
class Deferred<T> {
  readonly promise: Promise<T>;
  settled = false;
  private resolveFn: (value: T) => void = (): void => {
    throw new Error('Deferred is not ready');
  };
  private rejectFn: (error: unknown) => void = (): void => {
    throw new Error('Deferred is not ready');
  };

  constructor() {
    this.promise = new Promise<T>(
      (resolve: (value: T) => void, reject: (error: unknown) => void): void => {
        this.resolveFn = resolve;
        this.rejectFn = reject;
      },
    );
  }

  resolve(value: T): void {
    this.settled = true;
    this.resolveFn(value);
  }

  reject(error: unknown): void {
    this.settled = true;
    this.rejectFn(error);
  }
}

/**
 * Read-only syncs of bank connections: statements (and balances) of every linked syncable account
 * fetched through a `FintsSession`, stored with `mergeStatement` in one transaction, recorded as a
 * `sync_runs` row.
 *
 * One run per connection at a time: the slot is checked and taken in one synchronous turn, so of
 * two concurrent calls, also of two users, exactly one gets `busy`. A run marks the installation
 * busy (`whileBusy`) for its whole duration, so the database cannot be reconfigured under it. The bank dialog runs
 * outside any transaction; the merge transaction takes the account tables' lock (the CAMT import
 * waits for it, or the run waits for the import) and re-reads the links, so links changed during
 * the dialog are respected.
 *
 * Each run also writes its protocol (`SyncMessage`) into memory, for `state`.
 */
export class SyncService {
  private readonly active: Map<string, ActiveRun> = new Map<string, ActiveRun>();
  /** Connections held by `whileStopped` / `whileIdle`: no run can start. */
  private readonly blocked: Set<string> = new Set<string>();
  private readonly log: SyncLog;

  constructor(private readonly deps: SyncServiceDeps) {
    this.log = new SyncLog(deps.now);
  }

  /**
   * Starts a run and returns once its `sync_runs` row exists; the run goes on in the background.
   * A manual run waits for the TAN (`state`, `answerTan`).
   *
   * @throws BankConnectionServiceError `demo-mode`, `busy` (a run of the connection is going, or
   *   the database is being reconfigured), `not-found`, `pin-required`.
   */
  async syncNow(params: SyncNowParams): Promise<{ run_id: number }> {
    const started: { runId: Promise<number>; done: Promise<void> } = this.start({
      connectionId: params.connectionId,
      pin: params.pin ?? null,
      trigger: params.trigger,
      firstSync: params.trigger === 'setup' ? params.firstSync : null,
    });
    return { run_id: await started.runId };
  }

  /**
   * A scheduled run, awaited to its end; a TAN request pauses the connection (`tan-required`).
   * Throws like `syncNow` when the run cannot start.
   */
  async runScheduled(target: SyncTarget): Promise<void> {
    const started: { runId: Promise<number>; done: Promise<void> } = this.start({
      ...target,
      pin: null,
      trigger: 'scheduled',
      firstSync: null,
    });
    await started.runId;
    await started.done;
  }

  /**
   * Whether a run is going, its open TAN challenge, else the last run's id; with that run's
   * messages.
   */
  async state(target: SyncTarget): Promise<ConnectionSyncState> {
    this.refuseDemo();
    const running: ConnectionSyncState | null = this.runningState(target);
    if (running !== null) return running;
    await this.requireConnection(target.connectionId);
    const [last]: SyncRun[] = await this.deps.syncRuns.listRecent(target.connectionId, 1);
    const runId: number | null = last?.id ?? null;
    // A run that started during the reads is reported as running, not as a finished one.
    return (
      this.runningState(target) ?? {
        running: false,
        run_id: runId,
        challenge: null,
        messages: this.messagesOf(target, runId),
      }
    );
  }

  private runningState(target: SyncTarget): ConnectionSyncState | null {
    const run: ActiveRun | undefined = this.active.get(runKey(target));
    if (run === undefined) return null;
    return {
      running: true,
      run_id: run.runId,
      challenge: this.deps.registry.challenge(runKey(target)),
      messages: this.messagesOf(target, run.runId),
    };
  }

  private messagesOf(target: SyncTarget, runId: number | null): readonly SyncMessage[] {
    return runId === null ? [] : this.log.messages(target.connectionId, runId);
  }

  /**
   * Answers the running manual run's TAN challenge (`tan` omitted: "approved in the app").
   *
   * @throws BankConnectionServiceError `no-challenge` when no run asks for a TAN, or a typed TAN
   *   is missing.
   */
  async answerTan(target: SyncTarget, request: TanAnswerRequest): Promise<ConnectionSyncState> {
    this.refuseDemo();
    if (!this.active.has(runKey(target))) {
      throw new BankConnectionServiceError('no-challenge', 'No sync of this connection is running');
    }
    const result: TanAnswerResult = this.deps.registry.answer(runKey(target), request.tan);
    if (result === 'no-challenge') {
      throw new BankConnectionServiceError('no-challenge', 'The sync does not wait for a TAN');
    }
    if (result === 'tan-required') {
      throw new BankConnectionServiceError('no-challenge', 'The challenge needs a typed TAN');
    }
    return this.state(target);
  }

  /**
   * Runs `work` while no run of the connection is going or can start: a running run's TAN
   * challenge is cancelled (it fails with `tan-expired`) and its end awaited first. For removing
   * a connection: once `work` succeeded, the connection's messages are dropped. `busy` while
   * another `whileStopped`/`whileIdle` holds the connection.
   */
  async whileStopped<T>(target: SyncTarget, work: () => Promise<T>): Promise<T> {
    const key: string = runKey(target);
    for (let run = this.active.get(key); run !== undefined; run = this.active.get(key)) {
      this.deps.registry.cancel(key);
      await run.done;
    }
    return this.holding(key, async (): Promise<T> => {
      const result: T = await work();
      this.log.clear(target.connectionId);
      return result;
    });
  }

  /** Runs `work` while no run can start; `busy` when one is going. For changing the links. */
  async whileIdle<T>(target: SyncTarget, work: () => Promise<T>): Promise<T> {
    const key: string = runKey(target);
    if (this.active.has(key)) {
      throw new BankConnectionServiceError('busy', 'A sync of this connection is running');
    }
    return this.holding(key, work);
  }

  private async holding<T>(key: string, work: () => Promise<T>): Promise<T> {
    // Checked and taken in the same synchronous turn as the caller's last check.
    if (this.blocked.has(key)) {
      throw new BankConnectionServiceError('busy', 'The connection is being changed');
    }
    this.blocked.add(key);
    try {
      return await work();
    } finally {
      this.blocked.delete(key);
    }
  }

  /**
   * Takes the connection's slot synchronously, then begins the run in the background under
   * the busy mark. `runId` rejects when the run cannot begin; `done` never rejects.
   */
  private start(request: RunRequest): { runId: Promise<number>; done: Promise<void> } {
    this.refuseDemo();
    const key: string = runKey(request);
    if (this.active.has(key) || this.blocked.has(key)) {
      throw new BankConnectionServiceError('busy', 'A sync of this connection is running');
    }
    const run: ActiveRun = { runId: null, done: Promise.resolve() };
    this.active.set(key, run);
    const begun: Deferred<number> = new Deferred<number>();
    run.done = whileBusy(async (): Promise<void> => {
      const context: RunContext = await this.begin(request);
      // This run's own log: a late callback cannot write into a newer run's.
      const log: RunLog = this.log.open(request.connectionId, context.runId);
      log.step({ kind: 'connecting' });
      run.runId = context.runId;
      begun.resolve(context.runId);
      await this.execute(context, log);
    })
      .catch((error: unknown): void => {
        if (!begun.settled) {
          begun.reject(error instanceof BusyError ? reconfiguringError() : error);
          return;
        }
        // The top level of a background run: the run row records the outcome already.
        getLogger().error({ runId: run.runId, err: error }, 'A sync run could not be completed');
      })
      .finally((): void => {
        if (this.active.get(key) === run) this.active.delete(key);
      });
    return { runId: begun.promise, done: run.done };
  }

  /** Reads the connection, PIN and stored bank data, then opens the run row. */
  private async begin(request: RunRequest): Promise<RunContext> {
    const connection: BankConnection = await this.requireConnection(request.connectionId);
    const storedPin: EncryptedSecret | null = await this.deps.bankConnections.getPin(
      request.connectionId,
    );
    const pin: string = this.resolvePin(request, storedPin);
    const stored: StoredBankingInformation = readBankingInformation(
      await this.deps.bankConnections.getBankingInformation(request.connectionId),
    );
    const runId: number = await this.deps.syncRuns.start(request.connectionId, request.trigger);
    return { request, runId, connection, pin, storedPin, stored };
  }

  private resolvePin(request: RunRequest, storedPin: EncryptedSecret | null): string {
    if (request.pin !== null && request.pin !== '') return request.pin;
    if (storedPin === null) {
      throw new BankConnectionServiceError('pin-required', 'No PIN is stored for the connection');
    }
    return this.deps.crypto.decrypt(storedPin);
  }

  /** The bank dialog, then the merge; any failure is recorded on the run. Prunes old runs. */
  private async execute(context: RunContext, log: RunLog): Promise<void> {
    const { connectionId } = context.request;
    try {
      const session: FintsSession = this.openSession(context, log);
      const fetched: FetchedAccount[] = await this.fetch(context, { session, log });
      log.step({ kind: 'storing' });
      const newCount: number = await this.store(context, {
        fetched,
        bpd: session.bankingInformation(),
      });
      await this.deps.syncRuns.finish(context.runId, { status: 'ok', newCount, errorCode: null });
      // Before the slot is released: the first `running: false` answer has the last message.
      log.step({ kind: 'done', new_count: newCount });
    } catch (error: unknown) {
      const errorCode: FailureCode = await this.recordFailure(context, error);
      log.step({ kind: 'failed', error: errorCode, trace_id: currentTraceId() ?? null });
    }
    await this.deps.syncRuns.prune(connectionId, KEPT_RUNS);
  }

  private openSession(context: RunContext, log: RunLog): FintsSession {
    const { connection, request } = context;
    const prompt: TanPrompt =
      request.trigger === 'scheduled'
        ? UNATTENDED_PROMPT
        : this.deps.registry.createPrompt(runKey(request));
    return this.deps.sessions({
      login: {
        bankCode: connection.bank_code,
        serverUrl: connection.server_url,
        loginName: connection.login_name,
        customerId: connection.customer_id,
        pin: context.pin,
        tanMethod: connection.tan_method,
        tanMedium: connection.tan_medium,
        bankingInformation: context.stored.bpd,
      },
      prompt: reportingPrompt(prompt, log),
      onBankAnswers: (answers: readonly BankMessage[]): void => log.bank(answers),
    });
  }

  /** Statements and balance of every linked account the bank can serve read-only. */
  private async fetch(
    context: RunContext,
    dialog: { readonly session: FintsSession; readonly log: RunLog },
  ): Promise<FetchedAccount[]> {
    const { session, log } = dialog;
    const to: string = localDate(this.deps.now());
    const links: LinkedBankAccount[] = await this.deps.bankConnections.linkedAccounts(
      context.request.connectionId,
    );
    const fetched: FetchedAccount[] = [];
    for (const link of links) {
      const bankAccount: FintsBankAccount | undefined = context.stored.accounts.find(
        (account: FintsBankAccount): boolean =>
          account.accountNumber === link.bank_account_number &&
          account.subaccount === link.bank_subaccount,
      );
      // Unknown to the stored UPD, or e.g. a Depot: nothing to fetch read-only.
      if (bankAccount === undefined || !bankAccount.syncable) continue;
      const { from, overlapDays }: WindowStart = this.windowStart(context.request, link, to);
      const account: string = link.label ?? bankAccount.name ?? bankAccount.accountNumber;
      log.step({ kind: 'fetching', account });
      const statement: FintsStatement = await session.getStatements({
        account: ref(bankAccount),
        from,
        to,
      });
      const balance: StatementBalance | null = await session.getBalance(ref(bankAccount));
      fetched.push({ link, bankAccount, from, to, statement, balance });
      log.step({
        kind: 'fetched',
        account,
        count: statement.entries.length,
        from,
        overlap_days: overlapDays,
      });
    }
    return fetched;
  }

  /**
   * From the newest booked transaction minus `OVERLAP_DAYS`; the setup's first sync from as far
   * back as the bank allows (`all`) or from the newest booked transaction. `null` = all the bank
   * has, also for an account without any booked transaction.
   */
  private windowStart(request: RunRequest, link: LinkedBankAccount, to: string): WindowStart {
    if (request.firstSync === 'all') return { from: null, overlapDays: 0 };
    const last: string | null = link.last_booking_date;
    if (last === null) return { from: null, overlapDays: 0 };
    const overlapDays: number = request.firstSync === 'since-last-transaction' ? 0 : OVERLAP_DAYS;
    const from: string = addDays(last, -overlapDays);
    return { from: from > to ? to : from, overlapDays };
  }

  /**
   * Stores the fetched statements in one transaction under the account tables' lock, for the
   * accounts still linked as they were (re-read under the lock), plus the new BPD/UPD; a manual
   * or setup run also lifts a pause. Returns the number of new transactions.
   */
  private async store(
    context: RunContext,
    result: { readonly fetched: readonly FetchedAccount[]; readonly bpd: unknown },
  ): Promise<number> {
    const { connectionId, trigger } = context.request;
    const repo: SyncServiceDeps['bankConnections'] = this.deps.bankConnections;
    return inTransaction(async (): Promise<number> => {
      await lockAccountTables();
      if (!(await repo.lockForUpdate(connectionId))) {
        throw new Error(`Bank connection ${connectionId} was removed during the sync`);
      }
      const links: LinkedBankAccount[] = await repo.linkedAccounts(connectionId);
      let newCount = 0;
      for (const item of result.fetched) {
        const stillLinked: boolean = links.some(
          (link: LinkedBankAccount): boolean =>
            link.id === item.link.id &&
            link.bank_account_number === item.link.bank_account_number &&
            link.bank_subaccount === item.link.bank_subaccount,
        );
        if (!stillLinked) continue;
        const counts: MergeCounts = await mergeStatement(getDb(), {
          accountId: item.link.id,
          statement: toParsedStatement(item),
        });
        newCount += counts.new;
      }
      await repo.setBankingInformation(connectionId, { ...context.stored, bpd: result.bpd });
      if (trigger !== 'scheduled') await repo.setPaused(connectionId, null);
      return newCount;
    });
  }

  /** Records the failure with a code (never the bank's text) and pauses where the plan says. */
  private async recordFailure(context: RunContext, error: unknown): Promise<FailureCode> {
    const { connectionId } = context.request;
    let status: SyncRunStatus = 'failed';
    let errorCode: FailureCode = 'internal';
    let pause: BankConnectionPauseReason | null = null;
    let details: Record<string, unknown> = {};
    if (error instanceof TanRequiredError) {
      status = 'tan-required';
      errorCode = 'tan-required';
      pause = 'tan-required';
    } else if (error instanceof FintsError) {
      errorCode = error.code;
      details = loggableDetails(error);
      // Repeating a rejected login could make the bank lock it.
      if (error.code === 'pin-rejected' || error.code === 'login-rejected') pause = 'pin-rejected';
    }
    if (errorCode === 'internal') {
      getLogger().error({ runId: context.runId, connectionId, err: error }, 'A sync run failed');
    } else {
      // Only the code: a bank's message may quote personal data.
      getLogger().warn(
        { runId: context.runId, connectionId, code: errorCode, ...details },
        'A sync run did not succeed',
      );
    }
    if (pause !== null) await this.pause(context, pause);
    await this.deps.syncRuns.finish(context.runId, { status, newCount: 0, errorCode });
    return errorCode;
  }

  /**
   * Pauses automatic sync, unless the bank rejected a PIN and another one was stored during the run:
   * the rejection says nothing about the new PIN. The row lock keeps a new PIN from being stored
   * between the comparison and the pause.
   */
  private async pause(context: RunContext, reason: BankConnectionPauseReason): Promise<void> {
    const { connectionId } = context.request;
    const repo: SyncServiceDeps['bankConnections'] = this.deps.bankConnections;
    await inTransaction(async (): Promise<void> => {
      if (!(await repo.lockForUpdate(connectionId))) {
        throw new Error(`Bank connection ${connectionId} was removed during the sync`);
      }
      if (reason === 'pin-rejected') {
        const current: EncryptedSecret | null = await repo.getPin(connectionId);
        if (current !== null && !isSameSecret(current, context.storedPin)) return;
      }
      await repo.setPaused(connectionId, reason);
    });
  }

  private async requireConnection(connectionId: number): Promise<BankConnection> {
    const connection: BankConnection | null = await this.deps.bankConnections.get(connectionId);
    if (connection === null) {
      throw new BankConnectionServiceError('not-found', `No bank connection ${connectionId}`);
    }
    return connection;
  }

  private refuseDemo(): void {
    if (this.deps.dataSource === 'demo') {
      throw new BankConnectionServiceError('demo-mode', 'The demo data has no bank connections');
    }
  }
}

/** The fetched statement as the merge takes it; HKSAL's balance wins over the closing balance. */
function toParsedStatement(item: FetchedAccount): ParsedStatement {
  const dates: string[] = item.statement.entries.map((entry): string => entry.booking_date).sort();
  return {
    account: {
      iban: item.bankAccount.iban ?? item.bankAccount.accountNumber,
      bic: item.bankAccount.bic,
      holderName: item.bankAccount.holderName,
      currency: item.bankAccount.currency,
    },
    kind: 'statement',
    from: item.from ?? dates[0] ?? item.to,
    to: item.to,
    openingBalance: null,
    closingBalance: item.balance ?? item.statement.closingBalance,
    entries: item.statement.entries,
  };
}
