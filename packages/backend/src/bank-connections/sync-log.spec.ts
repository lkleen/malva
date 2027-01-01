import { describe, expect, it } from 'vitest';
import type { SyncMessage } from '@malva/shared/contracts/bank-connections';
import { runWithUserContext } from '../db/database';
import type { Db } from '../db/database';
import { createTestDb } from '../db/test-db';
import type { PendingChallenge, TanPrompt } from '../fints/fints-session';
import { MAX_SYNC_MESSAGES, RunLog, SyncLog, reportingPrompt } from './sync-log';

const NOW: Date = new Date('2026-12-21T12:00:00Z');
const now = (): Date => NOW;

const DECOUPLED: PendingChallenge = {
  kind: 'decoupled',
  message: null,
  image: null,
  pollDelayMs: 1,
};

const PROMPT: TanPrompt = {
  request: (): Promise<string | undefined> => Promise.resolve(undefined),
  settled: (): void => undefined,
};

function summary(log: RunLog): string[] {
  return log
    .messages()
    .map((message: SyncMessage): string =>
      message.kind === 'bank' ? `bank ${message.code}` : message.kind,
    );
}

describe('RunLog', () => {
  it('numbers and stamps the messages and hands out a copy', () => {
    const log: RunLog = new RunLog(1, now);
    log.step({ kind: 'connecting' });
    const snapshot: readonly SyncMessage[] = log.messages();
    log.step({ kind: 'storing' });

    expect(snapshot).toEqual([{ kind: 'connecting', seq: 1, at: NOW.toISOString() }]);
    expect(log.messages().map((message: SyncMessage): number => message.seq)).toEqual([1, 2]);
  });

  it('drops a bank message already sent since the last step', () => {
    const log: RunLog = new RunLog(1, now);
    const answers = [
      { code: 10, text: 'a' },
      { code: 20, text: 'b' },
    ];
    log.bank(answers);
    log.bank(answers);
    log.bank([{ code: 20, text: 'other' }]);
    log.step({ kind: 'storing' });
    log.bank(answers);

    expect(summary(log)).toEqual([
      'bank 10',
      'bank 20',
      'bank 20',
      'storing',
      'bank 10',
      'bank 20',
    ]);
  });

  it('keeps the newest messages up to the cap', () => {
    const log: RunLog = new RunLog(1, now);
    for (let index: number = 0; index < MAX_SYNC_MESSAGES + 5; index += 1) {
      log.step({ kind: 'storing' });
    }

    expect(log.messages()).toHaveLength(MAX_SYNC_MESSAGES);
    expect(log.messages()[0]?.seq).toBe(6);
    expect(log.messages().at(-1)?.seq).toBe(MAX_SYNC_MESSAGES + 5);
  });
});

describe('reportingPrompt', () => {
  it('records one request and one acceptance for a polled decoupled challenge', async () => {
    const log: RunLog = new RunLog(1, now);
    const prompt: TanPrompt = reportingPrompt(PROMPT, log);
    for (let poll: number = 0; poll < 3; poll += 1) {
      log.bank([{ code: 3956, text: 'Noch nicht freigegeben' }]);
      await prompt.request(DECOUPLED);
    }
    log.bank([{ code: 3956, text: 'Noch nicht freigegeben' }]);
    prompt.settled(true);
    // An order without a TAN records nothing.
    prompt.settled(true);

    expect(summary(log)).toEqual(['bank 3956', 'tan-requested', 'tan-accepted']);
  });

  it('records no acceptance when the bank refused the order', async () => {
    const log: RunLog = new RunLog(1, now);
    const prompt: TanPrompt = reportingPrompt(PROMPT, log);
    await prompt.request(DECOUPLED);
    prompt.settled(false);

    expect(summary(log)).toEqual(['tan-requested']);
  });
});

describe('SyncLog', () => {
  it('keeps only the last run of a connection, in the database it ran on', async () => {
    const first: Db = await createTestDb();
    const second: Db = await createTestDb();
    const log: SyncLog = new SyncLog(now);
    const inDatabase = <T>(database: Db, read: () => T): Promise<T> =>
      runWithUserContext({ user: null, database }, async (): Promise<T> => read());

    await inDatabase(first, (): void => {
      const old: RunLog = log.open(1, 1);
      old.step({ kind: 'connecting' });
      log.open(1, 2).step({ kind: 'storing' });
      // A late callback of the replaced run.
      old.bank([{ code: 1, text: 'late' }]);

      expect(log.messages(1, 1)).toEqual([]);
      expect(log.messages(1, 2)).toMatchObject([{ kind: 'storing' }]);
    });
    await expect(inDatabase(second, () => log.messages(1, 2))).resolves.toEqual([]);
    await inDatabase(first, (): void => {
      log.clear(1);
      expect(log.messages(1, 2)).toEqual([]);
    });
  });
});
