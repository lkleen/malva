import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal, type Signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { About } from '@malva/shared/contracts/about';
import { ApiService } from '../../core/services/api.service';
import { requestFailureOf, type RequestFailure } from '../../core/utils/trace-id';

export interface AboutFailure extends RequestFailure {
  /** The HTTP status; `0` when the server did not answer. */
  readonly status: number;
}

export type AboutState =
  | { readonly status: 'loading' }
  | { readonly status: 'loaded'; readonly about: About }
  | { readonly status: 'failed'; readonly failure: AboutFailure };

/** `GET /api/about`, loaded once for the About page; provide it on the page's component. */
@Injectable()
export class AboutStore {
  private readonly current = signal<AboutState>({ status: 'loading' });

  readonly state: Signal<AboutState> = this.current.asReadonly();

  /** The version that runs as released, or `null` when the running build is not a release. */
  readonly releasedVersion: Signal<string | null> = computed<string | null>(() => {
    const state: AboutState = this.current();
    if (state.status !== 'loaded' || state.about.build?.state !== 'release') return null;
    return state.about.version;
  });

  constructor() {
    inject(ApiService)
      .getAbout()
      .pipe(takeUntilDestroyed())
      .subscribe({
        next: (about: About): void => this.current.set({ status: 'loaded', about }),
        error: (error: unknown): void => {
          if (!(error instanceof HttpErrorResponse)) throw error;
          this.current.set({
            status: 'failed',
            failure: { status: error.status, ...requestFailureOf(error) },
          });
        },
      });
  }
}
