import { Injectable, computed, inject, signal, type Signal } from '@angular/core';
import type { Me, Role } from '@malva/shared/contracts/user';
import { Observable, finalize, of, shareReplay, tap } from 'rxjs';
import { landingOf } from '../utils/access';
import { requestFailureOf, type RequestFailure } from '../utils/trace-id';
import { ApiService } from './api.service';

/**
 * The signed-in user (`GET /api/me`), loaded once and shared app-wide: the route guards, the user
 * menu and the setup flow all read it. `database` flips to `configured` through `refresh()`
 * after the setup, and to `unconfigured` through `markUnconfigured()` when the backend answers `409`
 * `database-not-configured`. A refused request reloads the role through `revalidate()`.
 */
@Injectable({ providedIn: 'root' })
export class MeService {
  private readonly api = inject(ApiService);
  private readonly state = signal<Me | null>(null);
  private loading: Observable<Me> | null = null;
  private revalidating: Observable<Me> | null = null;
  /** Numbers the requests, so that a late answer never replaces a newer one. */
  private issued = 0;
  private applied = 0;

  /** `null` until the first answer. */
  readonly me: Signal<Me | null> = this.state.asReadonly();
  readonly user: Signal<string | null> = computed(() => this.state()?.user ?? null);
  /** `null` without access, and until the first answer. */
  readonly role: Signal<Role | null> = computed((): Role | null => this.state()?.role ?? null);
  readonly isOwner: Signal<boolean> = computed((): boolean => this.role() === 'owner');
  /** Owner or editor. */
  readonly canEdit: Signal<boolean> = computed(
    (): boolean => this.role() === 'owner' || this.role() === 'editor',
  );
  /** `false` once it is known that only the access page is open to this user. */
  readonly navigable: Signal<boolean> = computed((): boolean => {
    const me: Me | null = this.state();
    return me === null || landingOf(me) !== 'access';
  });
  /** The app runs on built-in sample data: nothing is saved and the database cannot be changed. */
  readonly isDemo: Signal<boolean> = computed(() => this.state()?.dataSource === 'demo');
  /** The app runs on a local database: the database cannot be changed. */
  readonly isLocal: Signal<boolean> = computed(() => this.state()?.dataSource === 'local');
  /** The last load failed; `user` stays as it was. */
  readonly error = signal<RequestFailure | null>(null);

  /** Emits the cached user, or loads it; concurrent callers share one request. */
  load(): Observable<Me> {
    const cached: Me | null = this.state();
    if (cached !== null) return of(cached);
    this.loading ??= this.refresh().pipe(
      finalize((): void => {
        this.loading = null;
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.loading;
  }

  /** Always asks the backend. */
  refresh(): Observable<Me> {
    const ticket: number = ++this.issued;
    return this.api.getMe().pipe(
      tap({
        next: (me: Me): void => {
          if (ticket < this.applied) return;
          this.applied = ticket;
          this.state.set(me);
          this.error.set(null);
        },
        error: (failure: unknown): void => {
          if (ticket >= this.applied) this.error.set(requestFailureOf(failure));
        },
      }),
    );
  }

  /** {@link refresh} for refused requests: those failing together share one. */
  revalidate(): Observable<Me> {
    this.revalidating ??= this.refresh().pipe(
      finalize((): void => {
        this.revalidating = null;
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.revalidating;
  }

  markUnconfigured(): void {
    const current: Me | null = this.state();
    if (current === null) throw new Error('markUnconfigured before the user was loaded');
    // An answer still on its way was asked for before this was known.
    this.applied = ++this.issued;
    this.state.set({ ...current, database: 'unconfigured' });
  }
}
