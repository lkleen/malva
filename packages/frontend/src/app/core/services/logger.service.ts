import { HttpErrorResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface SerializedError {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
}

/**
 * Structured fields of a log entry. Selected values only: never a request or response body,
 * headers or a query string (financial data, PINs).
 */
export type LogFields = Readonly<
  Record<string, string | number | boolean | SerializedError | null | undefined>
>;

export type LogEntry = LogFields & {
  readonly time: string;
  readonly level: LogLevel;
  /** The trace id of the request the entry relates to; `null` when it relates to none. */
  readonly traceId: string | null;
  readonly msg: string;
};

function serialize(error: unknown): SerializedError {
  if (!(error instanceof Error)) return { name: typeof error, message: String(error) };
  return { name: error.name, message: error.message, stack: error.stack };
}

/** The one place that writes to the browser console, with the backend's field names. */
@Injectable({ providedIn: 'root' })
export class LoggerService {
  debug(msg: string, fields: LogFields = {}): void {
    this.write('debug', msg, fields);
  }

  info(msg: string, fields: LogFields = {}): void {
    this.write('info', msg, fields);
  }

  warn(msg: string, fields: LogFields = {}): void {
    this.write('warn', msg, fields);
  }

  error(msg: string, fields: LogFields = {}): void {
    this.write('error', msg, fields);
  }

  /**
   * Logs a failure some code caught, or that nobody did. An HTTP failure is skipped: the trace
   * interceptor has already logged it (every `HttpClient` request of this app goes to its own
   * API), and the response object holds the body and the URL with its query.
   */
  unexpected(msg: string, error: unknown): void {
    if (error instanceof HttpErrorResponse) return;
    this.error(msg, { err: serialize(error) });
  }

  private write(level: LogLevel, msg: string, fields: LogFields): void {
    const traceId: LogFields[string] = fields['traceId'];
    const entry: LogEntry = {
      ...fields,
      time: new Date().toISOString(),
      level,
      traceId: typeof traceId === 'string' ? traceId : null,
      msg,
    };
    // eslint-disable-next-line no-console -- the logger is the one user of the console
    console[level](entry);
  }
}
