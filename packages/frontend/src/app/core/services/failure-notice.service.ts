import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal, untracked, type Signal } from '@angular/core';
import type { TranslationKey } from '../models/translation.model';
import { requestFailureOf, type RequestFailure } from '../utils/trace-id';
import { LoggerService } from './logger.service';

export interface FailureNotice extends RequestFailure {
  readonly key: TranslationKey;
}

/**
 * The app-wide failure message, for failures no view shows itself: a page that could not be opened
 * and errors nobody caught. A view that knows what failed shows its own, more precise message
 * instead. Displayed by `FailureNoticeComponent`.
 */
@Injectable({ providedIn: 'root' })
export class FailureNoticeService {
  private readonly logger: LoggerService = inject(LoggerService);
  private readonly state = signal<FailureNotice | null>(null);

  readonly notice: Signal<FailureNotice | null> = this.state.asReadonly();

  /** A page could not be opened: its guard or the download of its code failed. */
  navigationFailed(error: unknown): void {
    this.logger.unexpected('Could not open the page', error);
    this.show(error, 'failure.page');
  }

  /** An error nobody caught. */
  unhandled(error: unknown): void {
    this.logger.unexpected('Unhandled error', error);
    this.show(error, error instanceof HttpErrorResponse ? 'failure.request' : 'failure.unexpected');
  }

  dismiss(): void {
    this.state.set(null);
  }

  private show(error: unknown, otherwise: TranslationKey): void {
    const status: number | null = error instanceof HttpErrorResponse ? error.status : null;
    const key: TranslationKey =
      status === 0 ? 'failure.unreachable' : status === 403 ? 'failure.forbidden' : otherwise;
    // An error can surface while a template or a computed signal is being evaluated.
    untracked((): void => this.state.set({ key, ...requestFailureOf(error) }));
  }
}
