/* eslint-disable no-console -- the logger is the console sink */
import { Injectable } from '@angular/core';

export type LogContext = Readonly<Record<string, unknown>> & { traceId?: string };

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** Writes one structured object per call (time, level, msg, context) to the browser console. */
@Injectable({ providedIn: 'root' })
export class LoggerService {
  debug(msg: string, context?: LogContext): void {
    this.write('debug', msg, context);
  }

  info(msg: string, context?: LogContext): void {
    this.write('info', msg, context);
  }

  warn(msg: string, context?: LogContext): void {
    this.write('warn', msg, context);
  }

  error(msg: string, context?: LogContext): void {
    this.write('error', msg, context);
  }

  private write(level: LogLevel, msg: string, context: LogContext | undefined): void {
    console[level]({ time: new Date().toISOString(), level, msg, ...context });
  }
}
