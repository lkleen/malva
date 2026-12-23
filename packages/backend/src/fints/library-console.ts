/* eslint-disable no-console -- this file exists to keep a library's console output out of the log */
import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * `lib-fints` reports an answer it cannot read only on the console: for unreadable statements it
 * goes on with an empty list, and for an undecodable message it prints the bank's whole answer.
 * Neither may happen here: the first looks like "nothing new", the second puts banking data in the
 * log. During a library call its warnings and errors are therefore counted, never printed.
 */

interface LibraryCall {
  complained: boolean;
}

/** What a library call did: `complained` is true when it wrote a warning or an error. */
export type LibraryOutcome<T> =
  | { readonly status: 'returned'; readonly value: T; readonly complained: boolean }
  | { readonly status: 'threw'; readonly error: unknown; readonly complained: boolean };

const calls: AsyncLocalStorage<LibraryCall> = new AsyncLocalStorage<LibraryCall>();

type ConsoleMethod = 'warn' | 'error';

/** Wraps the global method once; outside a library call it prints as before. */
function intercept(method: ConsoleMethod): void {
  const original: (...args: unknown[]) => void = console[method].bind(console);
  console[method] = (...args: unknown[]): void => {
    const call: LibraryCall | undefined = calls.getStore();
    if (call === undefined) original(...args);
    else call.complained = true;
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
  const call: LibraryCall = { complained: false };
  try {
    const value: T = await calls.run(call, request);
    return { status: 'returned', value, complained: call.complained };
  } catch (error: unknown) {
    return { status: 'threw', error, complained: call.complained };
  }
}
