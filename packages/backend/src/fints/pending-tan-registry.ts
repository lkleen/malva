import type { TanChallenge } from '@malva/shared/contracts/bank-connections';
import { FintsError } from './fints-session';
import type { PendingChallenge, TanPrompt } from './fints-session';

export type TanAnswerResult = 'accepted' | 'no-challenge' | 'tan-required';

/** Fifteen minutes, as the plan sets for an unanswered challenge. */
export const TAN_TIMEOUT_MS: number = 15 * 60 * 1000;

interface Waiter {
  readonly resolve: (tan: string | undefined) => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
}

interface Entry {
  challenge: PendingChallenge;
  /** Epoch ms; fixed at the first appearance of a challenge, kept across decoupled polls. */
  readonly deadline: number;
  waiter: Waiter | null;
}

/**
 * The open TAN challenges, in process memory, keyed by a caller-built unique key (e.g.
 * `${user}:setup`): lib-fints keeps the open dialog in memory and cannot save it, so a restart
 * loses them. Never persisted, never logged.
 *
 * A typed TAN or photoTAN waits for `answer`. A decoupled challenge resolves by itself after the
 * bank's poll delay so the session asks the bank again; an `answer` makes it ask at once. The
 * timeout counts from the first appearance of a challenge on a key, across decoupled polls.
 */
export class PendingTanRegistry {
  private readonly entries: Map<string, Entry> = new Map<string, Entry>();

  constructor(private readonly timeoutMs: number) {}

  /** The prompt a session asks through. */
  createPrompt(key: string): TanPrompt {
    return {
      request: (challenge: PendingChallenge): Promise<string | undefined> =>
        this.request(key, challenge),
      settled: (): void => this.drop(key),
    };
  }

  /** Answers the open challenge of `key`; `tan` is ignored for a decoupled one. */
  answer(key: string, tan: string | undefined): TanAnswerResult {
    const entry: Entry | undefined = this.entries.get(key);
    if (entry === undefined || !this.isOpen(entry)) return 'no-challenge';
    if (entry.challenge.kind === 'decoupled') {
      // "I approved it": ask the bank now instead of after the poll delay.
      this.wake(entry, undefined);
      return 'accepted';
    }
    if (tan === undefined || tan.trim() === '') return 'tan-required';
    entry.challenge = { ...entry.challenge, image: null };
    this.wake(entry, tan.trim());
    return 'accepted';
  }

  /** The open challenge as the API serves it, or `null`. */
  challenge(key: string): TanChallenge | null {
    const entry: Entry | undefined = this.entries.get(key);
    if (entry === undefined || !this.isOpen(entry)) return null;
    const image: PendingChallenge['image'] = entry.challenge.image;
    return {
      kind: entry.challenge.kind,
      message: entry.challenge.message,
      image:
        image === null
          ? null
          : `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString('base64')}`,
    };
  }

  /** Drops the key; a waiting `request` rejects with `tan-expired`. */
  cancel(key: string): void {
    const entry: Entry | undefined = this.entries.get(key);
    if (entry === undefined) return;
    this.entries.delete(key);
    const waiter: Waiter | null = entry.waiter;
    if (waiter === null) return;
    clearTimeout(waiter.timer);
    entry.waiter = null;
    waiter.reject(new FintsError('tan-expired', 'The TAN challenge was cancelled'));
  }

  /** The order needs no further TAN: forget the entry, clear its timer. */
  private drop(key: string): void {
    const entry: Entry | undefined = this.entries.get(key);
    if (entry?.waiter) clearTimeout(entry.waiter.timer);
    this.entries.delete(key);
  }

  /** Waiting for an answer, or a decoupled challenge that is still being polled. */
  private isOpen(entry: Entry): boolean {
    return entry.waiter !== null || entry.challenge.kind === 'decoupled';
  }

  private wake(entry: Entry, tan: string | undefined): void {
    const waiter: Waiter | null = entry.waiter;
    if (waiter === null) return;
    clearTimeout(waiter.timer);
    entry.waiter = null;
    waiter.resolve(tan);
  }

  private request(key: string, challenge: PendingChallenge): Promise<string | undefined> {
    const previous: Entry | undefined = this.entries.get(key);
    if (previous?.waiter) throw new Error(`Key ${key} already waits for a TAN`);
    const now: number = Date.now();
    const continuesPolling: boolean =
      previous !== undefined &&
      previous.challenge.kind === 'decoupled' &&
      challenge.kind === 'decoupled';
    const deadline: number =
      previous !== undefined && continuesPolling ? previous.deadline : now + this.timeoutMs;
    if (now >= deadline) {
      this.entries.delete(key);
      return Promise.reject(new FintsError('tan-expired', 'The TAN challenge expired'));
    }
    const entry: Entry = { challenge, deadline, waiter: null };
    this.entries.set(key, entry);
    const remaining: number = deadline - now;
    const delay: number =
      challenge.kind === 'decoupled' ? Math.min(requirePollDelay(challenge), remaining) : remaining;
    return new Promise<string | undefined>(
      (resolve: (tan: string | undefined) => void, reject: (error: Error) => void): void => {
        const timer: NodeJS.Timeout = setTimeout((): void => {
          entry.waiter = null;
          if (Date.now() >= deadline) {
            this.entries.delete(key);
            reject(new FintsError('tan-expired', 'The TAN challenge expired'));
            return;
          }
          resolve(undefined);
        }, delay);
        timer.unref();
        entry.waiter = { resolve, reject, timer };
      },
    );
  }
}

function requirePollDelay(challenge: PendingChallenge): number {
  if (challenge.pollDelayMs === null) throw new Error('A decoupled challenge needs a poll delay');
  return challenge.pollDelayMs;
}
