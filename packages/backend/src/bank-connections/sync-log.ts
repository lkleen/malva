import type { SyncMessage } from '@malva/shared/contracts/bank-connections';
import { getDb } from '../db/database';
import type { Db } from '../db/database';
import type { BankMessage, PendingChallenge, TanPrompt } from '../fints/fints-session';

/** Messages kept per run; the oldest go first. */
export const MAX_SYNC_MESSAGES: number = 200;

type Unstamped<T> = T extends unknown ? Omit<T, 'seq' | 'at'> : never;

/** One of Malva's own steps, without the number and time the log adds. */
export type SyncStep = Unstamped<Exclude<SyncMessage, { kind: 'bank' }>>;

/** The protocol of one run. */
export class RunLog {
  private readonly entries: SyncMessage[] = [];
  private lastSeq: number = 0;
  /** The bank messages since the last step, so a status poll does not repeat them. */
  private readonly recentAnswers: Set<string> = new Set<string>();

  constructor(
    readonly runId: number,
    private readonly now: () => Date,
  ) {}

  step(step: SyncStep): void {
    // Polls follow `tan-requested` and repeat what the bank said when it asked.
    if (step.kind !== 'tan-requested') this.recentAnswers.clear();
    this.add({ ...step, ...this.stamp() });
  }

  /** Adds the bank's messages, except those it already sent since the last step. */
  bank(answers: readonly BankMessage[]): void {
    for (const { code, text } of answers) {
      const identity: string = `${code} ${text}`;
      if (this.recentAnswers.has(identity)) continue;
      this.recentAnswers.add(identity);
      this.add({ kind: 'bank', code, text, ...this.stamp() });
    }
  }

  /** A copy of the messages, oldest first. */
  messages(): readonly SyncMessage[] {
    return [...this.entries];
  }

  private stamp(): { seq: number; at: string } {
    this.lastSeq += 1;
    return { seq: this.lastSeq, at: this.now().toISOString() };
  }

  private add(message: SyncMessage): void {
    this.entries.push(message);
    if (this.entries.length > MAX_SYNC_MESSAGES) this.entries.shift();
  }
}

/**
 * The protocols of each connection's last run, in process memory only: they hold the bank's texts,
 * which are never logged or stored.
 */
export class SyncLog {
  /** With the database of the run: another database may reuse the connection and run ids. */
  private readonly runs: Map<number, { readonly database: Db; readonly log: RunLog }> = new Map<
    number,
    { readonly database: Db; readonly log: RunLog }
  >();

  constructor(private readonly now: () => Date) {}

  /** Starts the run's log, replacing the connection's previous one. */
  open(connectionId: number, runId: number): RunLog {
    const log: RunLog = new RunLog(runId, this.now);
    this.runs.set(connectionId, { database: getDb(), log });
    return log;
  }

  /** The run's messages; empty when the connection's log is not that run's. */
  messages(connectionId: number, runId: number): readonly SyncMessage[] {
    const entry: { readonly database: Db; readonly log: RunLog } | undefined =
      this.runs.get(connectionId);
    if (entry === undefined || entry.database !== getDb() || entry.log.runId !== runId) return [];
    return entry.log.messages();
  }

  clear(connectionId: number): void {
    this.runs.delete(connectionId);
  }
}

/**
 * `prompt` with its TAN steps written to `log`: `tan-requested` once for a decoupled challenge
 * however often it is polled (and once for every typed TAN), `tan-accepted` when the bank took it.
 */
export function reportingPrompt(prompt: TanPrompt, log: RunLog): TanPrompt {
  let requested: boolean = false;
  return {
    request: (challenge: PendingChallenge): Promise<string | undefined> => {
      if (!requested || challenge.kind !== 'decoupled') log.step({ kind: 'tan-requested' });
      requested = true;
      return prompt.request(challenge);
    },
    settled: (accepted: boolean): void => {
      prompt.settled(accepted);
      if (requested && accepted) log.step({ kind: 'tan-accepted' });
      requested = false;
    },
  };
}
