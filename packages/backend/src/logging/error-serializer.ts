/** An error as it appears in a log line: only the fields below, never the rest of the object. */
export interface SerializedError {
  readonly type: string;
  readonly message: string;
  readonly stack: string;
  readonly cause?: SerializedError;
  readonly errors?: readonly SerializedError[];
  /** One of `HARMLESS_FIELDS`. */
  readonly [field: string]: unknown;
}

/** Replaces a message that can quote data; the type, code and stack frames are kept. */
export const WITHHELD_MESSAGE: string = 'message withheld, it can quote data';

/**
 * The extra fields that are logged: they name code and schema objects, never contents. Anything
 * else stays out, above all PostgreSQL's `detail`, `where`, `hint`, `internalQuery`, PGlite's
 * `query`/`params`, mysql2's `sql`/`sqlMessage` and body-parser's `body`.
 */
const HARMLESS_FIELDS: readonly string[] = [
  'code',
  'errno',
  'syscall',
  'severity',
  'schema',
  'table',
  'column',
  'constraint',
  'routine',
  'status',
];

/** A PostgreSQL SQLSTATE: five characters, at least one digit (unlike Node's `EPIPE`). */
const SQLSTATE: RegExp = /^(?=.*\d)[0-9A-Z]{5}$/;

/**
 * The SQLSTATE classes whose messages only name connections, schema objects and server state. All
 * others are withheld: 22 and 23 quote row values, 28 and 3D the database user and name.
 */
const HARMLESS_SQLSTATE_CLASSES: readonly string[] = ['08', '40', '42', '53', '55', '57', '58'];

/** A stack frame line, as opposed to a line of a multi-line message. */
const STACK_FRAME: RegExp = /^\s+at .*(:\d+:\d+\)?|\(native\)|<anonymous>\)?)$/;

/** Whether the error's message can quote a request, a row or a credential. */
function canQuoteData(error: Error): boolean {
  // JSON.parse quotes a piece of its input; a ZodError quotes the values it received.
  if (error instanceof SyntaxError || error.name === 'SyntaxError') return true;
  if (error.name === 'ZodError') return true;
  // mysql2: duplicate entries, truncated values, refused logins.
  if ('sqlMessage' in error || 'sqlState' in error) return true;
  const code: unknown = 'code' in error ? error.code : undefined;
  if (typeof code !== 'string') return false;
  // Node: `The "x" argument must be ... Received 'the value'`.
  if (code.startsWith('ER_') || code.startsWith('ERR_INVALID_ARG_')) return true;
  return SQLSTATE.test(code) && !HARMLESS_SQLSTATE_CLASSES.includes(code.slice(0, 2));
}

/** `error.stack` without its header, which repeats the original message. */
function stackFrames(error: Error): string[] {
  const stack: string = error.stack ?? '';
  const messageStart: number = stack.indexOf(error.message);
  const frames: string =
    messageStart < 0 ? stack : stack.slice(messageStart + error.message.length);
  return frames.split('\n').filter((line: string): boolean => STACK_FRAME.test(line));
}

function typeOf(error: Error): string {
  // `pg` names its errors just `error`; their class says more.
  return error.name.toLowerCase() === 'error' ? error.constructor.name : error.name;
}

function serialize(error: unknown, seen: readonly unknown[]): SerializedError {
  if (!(error instanceof Error)) {
    // The thrown value itself may be anything, so only its type is logged.
    return { type: typeof error, message: 'a value that is not an Error was thrown', stack: '' };
  }
  const type: string = typeOf(error);
  const message: string = canQuoteData(error) ? WITHHELD_MESSAGE : error.message;
  const fields: Record<string, unknown> = {};
  for (const field of HARMLESS_FIELDS) {
    const value: unknown = (error as unknown as Record<string, unknown>)[field];
    if (typeof value === 'string' || typeof value === 'number') fields[field] = value;
  }
  const path: readonly unknown[] = [...seen, error];
  const cause: unknown = error.cause;
  const errors: readonly unknown[] = error instanceof AggregateError ? error.errors : [];
  const nested: unknown[] = errors.filter((entry: unknown): boolean => !path.includes(entry));
  return {
    type,
    message,
    stack: [`${type}: ${message}`, ...stackFrames(error)].join('\n'),
    ...fields,
    ...(cause === undefined || path.includes(cause) ? {} : { cause: serialize(cause, path) }),
    ...(nested.length === 0
      ? {}
      : { errors: nested.map((entry: unknown): SerializedError => serialize(entry, path)) }),
  };
}

/** The `err` serializer of the logger: an allowlist, safe for errors that carry banking data. */
export function serializeError(error: unknown): SerializedError {
  return serialize(error, []);
}
