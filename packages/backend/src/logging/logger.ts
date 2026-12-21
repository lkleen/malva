import pino from 'pino';
import type { DestinationStream, Level, Logger } from 'pino';
import { currentTraceId } from './trace-context';

const LOG_LEVEL: Level = 'info';

/** Secret fields, redacted at the top level of a log object and one level below it. */
const SECRET_KEYS: readonly string[] = ['pin', 'tan', 'password', 'credentialsKey'];

const REDACT_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-internal-auth-secret"]',
  ...SECRET_KEYS,
  ...SECRET_KEYS.map((key: string): string => `*.${key}`),
];

/** A logger writing to `destination`; the shared `logger` writes to stdout. */
export function createLogger(destination: DestinationStream): Logger {
  return pino(
    {
      level: LOG_LEVEL,
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label: string): { level: string } => ({ level: label }) },
      base: undefined,
      // The trace of the surrounding request or job. Skipped when the logger is a child already
      // bound to a trace id (pino-http's request logger), so a line never carries it twice.
      mixin: (_merge: object, _level: number, self: Logger): { traceId?: string } => {
        const traceId: string | undefined = currentTraceId();
        if (traceId === undefined || 'traceId' in self.bindings()) return {};
        return { traceId };
      },
      redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
    },
    destination,
  );
}

export const logger: Logger = createLogger(pino.destination(1));
