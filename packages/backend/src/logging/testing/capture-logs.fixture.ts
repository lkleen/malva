import type { DestinationStream, Logger } from 'pino';
import { createLogger, installLogger } from '../logger';

export type LogLine = Record<string, unknown>;

export interface LogCapture {
  readonly logger: Logger;
  /** Everything written so far, exactly as it would reach stdout. */
  readonly text: () => string;
  readonly lines: () => LogLine[];
}

/** Installs a logger at the lowest level that keeps its output for the test to read. */
export function captureLogs(): LogCapture {
  const written: string[] = [];
  const destination: DestinationStream = {
    write: (line: string): void => {
      written.push(line);
    },
  };
  const logger: Logger = createLogger('trace', destination);
  installLogger(logger);
  return {
    logger,
    text: (): string => written.join(''),
    lines: (): LogLine[] => written.map((line: string): LogLine => JSON.parse(line) as LogLine),
  };
}
