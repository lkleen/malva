import type { SyncMessage } from '@malva/shared/contracts/bank-connections';

/** One of Malva's own steps. */
export type SyncStepMessage = Exclude<SyncMessage, { kind: 'bank' }>;
export type SyncBankMessage = Extract<SyncMessage, { kind: 'bank' }>;

export type SyncStepMark = 'done' | 'running' | 'failed';

/** One line of the sync panel: a step with what the bank said about it. */
export interface SyncStep {
  /** Of its first message, so the line stays the same one while it progresses. */
  readonly key: number;
  /** When it got this far. */
  readonly at: string;
  /** `null` for texts of the bank whose step the server no longer has. */
  readonly message: SyncStepMessage | null;
  readonly mark: SyncStepMark;
  readonly bank: readonly SyncBankMessage[];
}

/** The steps that are going on until another message ends them, and which one does. */
const ENDED_BY: Readonly<Partial<Record<SyncStepMessage['kind'], SyncStepMessage['kind']>>> = {
  'tan-requested': 'tan-accepted',
  fetching: 'fetched',
};

/** Whether `next` says how `step` went on, rather than what came after it. */
function continues(step: SyncStepMessage | null, next: SyncStepMessage): boolean {
  if (step === null) return false;
  // A second TAN for the same step, after the first one was wrong.
  if (step.kind === 'tan-requested' && next.kind === 'tan-requested') return true;
  return ENDED_BY[step.kind] === next.kind;
}

function markOf(step: SyncStepMessage | null, next: SyncStepMessage | null): SyncStepMark {
  if (step?.kind === 'failed') return 'failed';
  const finished: boolean =
    step === null ||
    step.kind === 'done' ||
    step.kind === 'fetched' ||
    step.kind === 'tan-accepted';
  if (finished) return 'done';
  // An open step: the next one shows that it went well, or that it is where the sync stopped.
  if (next === null) return 'running';
  return next.kind === 'failed' ? 'failed' : 'done';
}

/**
 * The messages of a run as the steps to show: a step and its result are one line, and the texts of
 * the bank belong to the step before them.
 */
export function syncSteps(messages: readonly SyncMessage[]): readonly SyncStep[] {
  const steps: Omit<SyncStep, 'mark'>[] = [];
  for (const message of messages) {
    const last: Omit<SyncStep, 'mark'> | undefined = steps.at(-1);
    const { seq: key, at }: SyncMessage = message;
    if (message.kind === 'bank') {
      if (last === undefined) steps.push({ key, at, message: null, bank: [message] });
      else steps[steps.length - 1] = { ...last, bank: [...last.bank, message] };
    } else if (last !== undefined && continues(last.message, message)) {
      steps[steps.length - 1] = { ...last, at, message };
    } else {
      steps.push({ key, at, message, bank: [] });
    }
  }
  return steps.map((step: Omit<SyncStep, 'mark'>, index: number): SyncStep => ({
    ...step,
    mark: markOf(step.message, steps[index + 1]?.message ?? null),
  }));
}
