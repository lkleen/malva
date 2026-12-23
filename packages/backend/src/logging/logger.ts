import pino from 'pino';
import type { DestinationStream, LevelWithSilent, LogFn, Logger, LoggerOptions } from 'pino';
import { serializeError } from './error-serializer';
import { currentTraceId } from './trace-context';

/** Secrets that must never be printed. They match at the top level of a line and one level down. */
const SECRET_KEYS: readonly string[] = [
  'pin',
  'tan',
  'password',
  'DB_PASSWORD',
  'credentialsKey',
  'CREDENTIALS_KEY',
  'INTERNAL_PROXY_SECRET',
  'FINTS_PRODUCT_ID',
  'productId',
  'authorization',
  'cookie',
  'x-internal-auth-secret',
];

/**
 * pino uses `err.message` as `msg` when a call has no message, which would bypass the `err`
 * serializer. Such a call gets a fixed message instead.
 */
function logWithoutErrorMessage(this: Logger, args: Parameters<LogFn>, method: LogFn): void {
  const [data, message]: unknown[] = args;
  if (typeof data === 'object' && message === undefined) {
    method.call(this, data, 'No message');
    return;
  }
  method.apply(this, args);
}

/**
 * Creates a JSON logger. The app has one, created in `server.ts` from the validated config; specs
 * pass a `destination` to capture the lines.
 */
export function createLogger(level: LevelWithSilent, destination?: DestinationStream): Logger {
  const options: LoggerOptions = {
    level,
    base: { service: 'malva-backend' },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label: string): { level: string } => ({ level: label }) },
    serializers: { err: serializeError },
    hooks: { logMethod: logWithoutErrorMessage },
    // A request's logger is already bound to its trace id: never print it twice.
    mixin: (_merge: object, _level: number, self: Logger): { traceId?: string } => {
      const traceId: string | undefined = currentTraceId();
      return traceId === undefined || 'traceId' in self.bindings() ? {} : { traceId };
    },
    redact: {
      paths: SECRET_KEYS.flatMap((key: string): string[] => [`["${key}"]`, `*["${key}"]`]),
      censor: '[Redacted]',
    },
  };
  return destination === undefined ? pino(options) : pino(options, destination);
}

let rootLogger: Logger | null = null;

/** Makes `logger` the one `getLogger()` returns. Called once at startup (and by specs). */
export function installLogger(logger: Logger): void {
  rootLogger = logger;
}

/**
 * The app's logger. Call it where a line is written, not at module level: modules are loaded before
 * the config is validated and the logger exists.
 */
export function getLogger(): Logger {
  if (rootLogger === null) throw new Error('The logger is not installed yet');
  return rootLogger;
}
