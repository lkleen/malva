/* eslint-disable no-console -- this file exists to keep a library's console output out of the log */
import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * `lib-fints` reports an answer it cannot read only on the console: for unreadable statements it
 * goes on with an empty list, and for an undecodable message it prints the bank's whole answer.
 * Neither may happen here: the first looks like "nothing new", the second puts banking data in the
 * log. During a library call its warnings and errors are therefore never printed; only the place in
 * the code where the first one arose is kept, because messages can quote the bank's answer.
 */

/** Where the library gave up on an answer; holds nothing of the answer, so it is safe to log. */
export interface LibraryComplaint {
  /** The error's class; `null` when the library logged no error object. */
  readonly errorName: string | null;
  /** The innermost stack frames as `function (file:line)`. */
  readonly frames: readonly string[];
}

interface LibraryCall {
  complaint: LibraryComplaint | null;
}

/** What a library call did: `complaint` is set when it wrote a warning or an error. */
export type LibraryOutcome<T> =
  | { readonly status: 'returned'; readonly value: T; readonly complaint: LibraryComplaint | null }
  | {
      readonly status: 'threw';
      readonly error: unknown;
      readonly complaint: LibraryComplaint | null;
    };

const calls: AsyncLocalStorage<LibraryCall> = new AsyncLocalStorage<LibraryCall>();

const MAX_FRAMES = 6;
/** `at fn (path/file.js:12:3)` or `at path/file.js:12:3`; a message line does not match. */
const STACK_FRAME: RegExp =
  /^\s+at (?:(?:async )?([\w$.<> ]+) \()?(?:[^()]*\/)?([\w.-]+\.[cm]?[jt]s:\d+):\d+\)?$/;

function describeComplaint(args: readonly unknown[]): LibraryComplaint {
  const error: Error | undefined = args.find((arg: unknown): arg is Error => arg instanceof Error);
  if (error === undefined) return { errorName: null, frames: [] };
  // The stack starts with the message, which can quote the answer: cut it off before reading.
  const stack: string = error.stack ?? '';
  const start: number = stack.indexOf(error.message);
  const frames: string[] = (start === -1 ? '' : stack.slice(start + error.message.length))
    .split('\n')
    .map((line: string): RegExpExecArray | null => STACK_FRAME.exec(line))
    .filter((match: RegExpExecArray | null): match is RegExpExecArray => match !== null)
    .slice(0, MAX_FRAMES)
    .map((match: RegExpExecArray): string => `${match[1] ?? '<anonymous>'} (${match[2]})`);
  return { errorName: error.constructor.name, frames };
}

type ConsoleMethod = 'warn' | 'error';

/** Wraps the global method once; outside a library call it prints as before. */
function intercept(method: ConsoleMethod): void {
  const original: (...args: unknown[]) => void = console[method].bind(console);
  console[method] = (...args: unknown[]): void => {
    const call: LibraryCall | undefined = calls.getStore();
    if (call === undefined) original(...args);
    else call.complaint ??= describeComplaint(args);
  };
}

let intercepted = false;

/** Runs one `lib-fints` call; concurrent calls and everything else in the process are unaffected. */
export async function runLibraryCall<T>(request: () => Promise<T>): Promise<LibraryOutcome<T>> {
  if (!intercepted) {
    intercept('warn');
    intercept('error');
    intercepted = true;
  }
  const call: LibraryCall = { complaint: null };
  try {
    const value: T = await calls.run(call, request);
    return { status: 'returned', value, complaint: call.complaint };
  } catch (error: unknown) {
    return { status: 'threw', error, complaint: call.complaint };
  }
}
