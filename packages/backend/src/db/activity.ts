/**
 * What the installation has in flight, whoever started it, so work that must not overlap is refused
 * (`409 busy`):
 *
 * - **busy** — counted per run: a sync, an import, or a write of a connection's links or PIN;
 * - **reconfiguring** — exclusive: the database connection is being changed.
 *
 * Nothing can be marked busy while the installation is reconfiguring, and reconfiguring cannot start
 * while it is busy. Every check and the mark it guards happen in the same synchronous turn, so two
 * requests can never both pass the check. The state is in-process: the app runs as one process.
 */

/** Work is in progress that the refused work must not overlap. */
export class BusyError extends Error {
  constructor() {
    super('A sync, an import or a reconfiguration is in progress');
    this.name = 'BusyError';
  }
}

let busyRuns = 0;
let reconfiguring = false;

/** Marks one more run; throws `BusyError` while the installation is reconfiguring. */
export function markBusy(): void {
  if (reconfiguring) throw new BusyError();
  busyRuns += 1;
}

/** Throws when nothing was marked: an unbalanced unmark is a bug. */
export function unmarkBusy(): void {
  if (busyRuns === 0) throw new Error('Nothing is marked busy');
  busyRuns -= 1;
}

export function isBusy(): boolean {
  return busyRuns > 0;
}

/** Starts the exclusive reconfiguration; throws `BusyError` while busy or already reconfiguring. */
export function beginReconfiguring(): void {
  if (busyRuns > 0 || reconfiguring) throw new BusyError();
  reconfiguring = true;
}

/** Throws when nothing was reconfiguring: an unbalanced end is a bug. */
export function endReconfiguring(): void {
  if (!reconfiguring) throw new Error('Nothing is reconfiguring');
  reconfiguring = false;
}

export function isReconfiguring(): boolean {
  return reconfiguring;
}

/** Runs `work` as one run (see `markBusy`). */
export async function whileBusy<T>(work: () => Promise<T>): Promise<T> {
  markBusy();
  try {
    return await work();
  } finally {
    unmarkBusy();
  }
}

/** Runs `work` as the exclusive reconfiguration (see `beginReconfiguring`). */
export async function whileReconfiguring<T>(work: () => Promise<T>): Promise<T> {
  beginReconfiguring();
  try {
    return await work();
  } finally {
    endReconfiguring();
  }
}
