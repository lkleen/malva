import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FintsError } from './fints-session';
import type { PendingChallenge, TanPrompt } from './fints-session';
import { PendingTanRegistry } from './pending-tan-registry';

const TIMEOUT_MS: number = 15 * 60 * 1000;
const KEY: string = 'alice:setup';

const tanChallenge: PendingChallenge = {
  kind: 'tan',
  message: 'Bitte TAN eingeben',
  image: null,
  pollDelayMs: null,
};
const photoChallenge: PendingChallenge = {
  ...tanChallenge,
  kind: 'phototan',
  image: { mimeType: 'image/png', bytes: new Uint8Array([1, 2, 3]) },
};
const decoupledChallenge: PendingChallenge = {
  ...tanChallenge,
  kind: 'decoupled',
  message: 'Bitte in der App freigeben',
  pollDelayMs: 5000,
};

let registry: PendingTanRegistry;
let prompt: TanPrompt;

function isExpired(error: unknown): boolean {
  return error instanceof FintsError && error.code === 'tan-expired';
}

beforeEach(() => {
  vi.useFakeTimers();
  registry = new PendingTanRegistry(TIMEOUT_MS);
  prompt = registry.createPrompt(KEY);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('PendingTanRegistry with a typed TAN', () => {
  it('resolves the request with the answered TAN, trimmed', async () => {
    const answer: Promise<string | undefined> = prompt.request(tanChallenge);

    expect(registry.challenge(KEY)).toEqual({
      kind: 'tan',
      message: 'Bitte TAN eingeben',
      image: null,
    });
    expect(registry.answer(KEY, ' 123456 ')).toBe('accepted');
    await expect(answer).resolves.toBe('123456');
    expect(registry.challenge(KEY)).toBeNull();
  });

  it('demands a TAN and keeps waiting without one', async () => {
    const answer: Promise<string | undefined> = prompt.request(tanChallenge);

    expect(registry.answer(KEY, undefined)).toBe('tan-required');
    expect(registry.answer(KEY, '  ')).toBe('tan-required');
    expect(registry.challenge(KEY)).not.toBeNull();
    registry.answer(KEY, '1');
    await answer;
  });

  it('answers no-challenge for an unknown key and after the answer', async () => {
    expect(registry.answer('nobody', '1')).toBe('no-challenge');
    const answer: Promise<string | undefined> = prompt.request(tanChallenge);
    registry.answer(KEY, '1');
    await answer;

    expect(registry.answer(KEY, '2')).toBe('no-challenge');
  });

  it('expires after the timeout and forgets the challenge', async () => {
    const outcome: Promise<unknown> = prompt
      .request(tanChallenge)
      .catch((error: unknown): unknown => error);

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);

    expect(isExpired(await outcome)).toBe(true);
    expect(registry.challenge(KEY)).toBeNull();
    expect(registry.answer(KEY, '1')).toBe('no-challenge');
  });

  it('refuses a second request while the first still waits', () => {
    void prompt.request(tanChallenge);

    expect(() => prompt.request(tanChallenge)).toThrow('already waits');
  });

  it('keeps keys apart', async () => {
    const other: TanPrompt = registry.createPrompt('bob:setup');
    const answer: Promise<string | undefined> = other.request(tanChallenge);

    expect(registry.challenge(KEY)).toBeNull();
    expect(registry.answer(KEY, '1')).toBe('no-challenge');
    registry.answer('bob:setup', '2');
    await expect(answer).resolves.toBe('2');
  });
});

describe('PendingTanRegistry with a photoTAN', () => {
  it('serves the image as a data URL while open and drops the bytes once answered', async () => {
    const answer: Promise<string | undefined> = prompt.request(photoChallenge);

    expect(registry.challenge(KEY)?.image).toBe('data:image/png;base64,AQID');
    registry.answer(KEY, '42');
    await answer;

    expect(registry.challenge(KEY)).toBeNull();
  });
});

describe('PendingTanRegistry with a decoupled challenge', () => {
  it('resolves undefined after the poll delay so the session asks the bank again', async () => {
    const answer: Promise<string | undefined> = prompt.request(decoupledChallenge);
    let settled: boolean = false;
    void answer.then((): void => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(4999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await expect(answer).resolves.toBeUndefined();
    // Still open between two polls, until the session reports the order settled.
    expect(registry.challenge(KEY)?.kind).toBe('decoupled');
    prompt.settled();
    expect(registry.challenge(KEY)).toBeNull();
  });

  it('polls at once when acknowledged, ignoring any TAN', async () => {
    const answer: Promise<string | undefined> = prompt.request(decoupledChallenge);

    expect(registry.answer(KEY, 'ignored')).toBe('accepted');

    await expect(answer).resolves.toBeUndefined();
  });

  it('counts the timeout from the first poll', async () => {
    let polls: number = 0;
    const poll = async (): Promise<unknown> => {
      try {
        while (true) {
          await prompt.request(decoupledChallenge);
          polls += 1;
        }
      } catch (error: unknown) {
        return error;
      }
    };
    const outcome: Promise<unknown> = poll();

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);

    expect(isExpired(await outcome)).toBe(true);
    expect(polls).toBe(TIMEOUT_MS / 5000 - 1);
  });

  it('starts a fresh timeout once the order is settled', async () => {
    const first: Promise<string | undefined> = prompt.request(decoupledChallenge);
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 5000);
    await first;
    prompt.settled();
    await vi.advanceTimersByTimeAsync(4000);

    const second: Promise<string | undefined> = prompt.request(decoupledChallenge);
    await vi.advanceTimersByTimeAsync(5000);

    await expect(second).resolves.toBeUndefined();
  });
});

describe('PendingTanRegistry.cancel', () => {
  it('rejects a waiting request with tan-expired and clears its timer', async () => {
    const outcome: Promise<unknown> = prompt
      .request(tanChallenge)
      .catch((error: unknown): unknown => error);

    registry.cancel(KEY);

    expect(isExpired(await outcome)).toBe(true);
    expect(registry.challenge(KEY)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is a no-op for an unknown key', () => {
    expect(() => registry.cancel('nobody')).not.toThrow();
  });
});

describe('PendingTanRegistry.settled', () => {
  it('forgets the challenge and clears its timer', () => {
    void prompt.request(tanChallenge);

    prompt.settled();

    expect(registry.challenge(KEY)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
