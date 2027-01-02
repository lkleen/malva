import type { SyncMessage } from '@malva/shared/contracts/bank-connections';
import { type SyncStep, syncSteps } from './sync-steps';

type Unstamped<T> = T extends unknown ? Omit<T, 'seq' | 'at'> : never;

function run(...messages: Unstamped<SyncMessage>[]): readonly SyncMessage[] {
  return messages.map((message: Unstamped<SyncMessage>, index: number): SyncMessage => ({
    ...message,
    seq: index + 1,
    at: `2027-01-01T20:00:0${index}Z`,
  }));
}

function outline(steps: readonly SyncStep[]): (string | number)[][] {
  return steps.map((step: SyncStep) => [
    step.message?.kind ?? 'none',
    step.mark,
    ...step.bank.map((answer) => answer.code),
  ]);
}

describe('syncSteps', () => {
  it('shows a step and its result as one line, with the texts of the bank below it', () => {
    const steps: readonly SyncStep[] = syncSteps(
      run(
        { kind: 'connecting' },
        { kind: 'bank', code: 10, text: 'received' },
        { kind: 'tan-requested' },
        { kind: 'bank', code: 3955, text: 'approve' },
        { kind: 'tan-accepted' },
        { kind: 'fetching', account: 'Giro' },
        { kind: 'bank', code: 20, text: 'done' },
        { kind: 'fetched', account: 'Giro', count: 12, from: null, overlap_days: 0 },
        { kind: 'fetching', account: 'Savings' },
      ),
    );

    expect(outline(steps)).toEqual([
      ['connecting', 'done', 10],
      ['tan-accepted', 'done', 3955],
      ['fetched', 'done', 20],
      ['fetching', 'running'],
    ]);
    expect(steps[1]).toMatchObject({ key: 3, at: '2027-01-01T20:00:04Z' });
  });

  it('marks where a sync stopped', () => {
    const failed = { kind: 'failed', error: 'bank-refused', trace_id: null } as const;
    expect(
      outline(
        syncSteps(
          run(
            { kind: 'connecting' },
            { kind: 'fetching', account: 'Giro' },
            { kind: 'bank', code: 9010, text: 'refused' },
            failed,
          ),
        ),
      ),
    ).toEqual([
      ['connecting', 'done'],
      ['fetching', 'failed', 9010],
      ['failed', 'failed'],
    ]);
  });

  it('asks for a second TAN on the same line, and ends with the result', () => {
    expect(
      outline(
        syncSteps(
          run(
            { kind: 'tan-requested' },
            { kind: 'tan-requested' },
            { kind: 'storing' },
            { kind: 'done', new_count: 0 },
          ),
        ),
      ),
    ).toEqual([
      ['tan-requested', 'done'],
      ['storing', 'done'],
      ['done', 'done'],
    ]);
  });

  it('keeps texts of the bank whose step is gone', () => {
    expect(outline(syncSteps(run({ kind: 'bank', code: 20, text: 'done' })))).toEqual([
      ['none', 'done', 20],
    ]);
  });
});
