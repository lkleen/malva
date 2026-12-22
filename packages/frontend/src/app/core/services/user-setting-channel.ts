import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Signal, computed, inject, signal } from '@angular/core';
import { Observable, Subject, Subscription, catchError, concatMap, of, tap } from 'rxjs';
import { LoggerService } from './logger.service';

export interface UserSettingChannelOptions<T> {
  /** Fetches the stored value; called once on construction. */
  readonly load: () => Observable<T>;
  /** Shown until the first load or write is confirmed. */
  readonly initial: T;
  /** Names the setting in log messages, e.g. 'date presets'. */
  readonly label: string;
  readonly destroyRef: DestroyRef;
}

/**
 * Loads one per-user setting once and funnels every write through a single serial queue, so the
 * server receives them in call order. `value` only changes after the server confirmed a write or
 * the load answered — unsaved state is never exposed. A failed write sets `saveError` and the
 * queue keeps running. Not injectable: a service owns one instance, created in its constructor (an injection context, for the logger).
 */
export class UserSettingChannel<T> {
  private readonly logger: LoggerService = inject(LoggerService);
  private readonly valueState: ReturnType<typeof signal<T>>;
  private readonly loadedState = signal<boolean>(false);
  private readonly loadErrorState = signal<boolean>(false);
  private readonly pending = signal<number>(0);
  private readonly saveErrorState = signal<boolean>(false);
  private readonly writes: Subject<Observable<T>> = new Subject();

  readonly value: Signal<T>;
  readonly loaded: Signal<boolean> = this.loadedState.asReadonly();
  readonly loadError: Signal<boolean> = this.loadErrorState.asReadonly();
  readonly saving: Signal<boolean> = computed((): boolean => this.pending() > 0);
  readonly saveError: Signal<boolean> = this.saveErrorState.asReadonly();

  constructor(options: UserSettingChannelOptions<T>) {
    this.valueState = signal<T>(options.initial);
    this.value = this.valueState.asReadonly();

    const load: Subscription = options.load().subscribe({
      next: (value: T) => {
        // A write that finished before the initial load did is newer than the load result.
        if (!this.loadedState()) this.valueState.set(value);
        this.loadedState.set(true);
      },
      error: (error: unknown) => {
        this.logUnlessHttp('Could not load setting', options.label, error);
        this.loadErrorState.set(true);
      },
    });

    const queue: Subscription = this.writes
      .pipe(
        concatMap((write: Observable<T>) =>
          write.pipe(
            tap((value: T) => {
              this.valueState.set(value);
              this.loadedState.set(true);
              this.saveErrorState.set(false);
            }),
            catchError((error: unknown) => {
              this.logUnlessHttp('Could not save setting', options.label, error);
              this.saveErrorState.set(true);
              return of(null);
            }),
            tap(() => this.pending.update((count: number) => count - 1)),
          ),
        ),
      )
      .subscribe();

    options.destroyRef.onDestroy(() => {
      load.unsubscribe();
      queue.unsubscribe();
    });
  }

  /** Queues a write; `value` adopts what the observable emits once the server confirmed. */
  enqueue(write: Observable<T>): void {
    this.pending.update((count: number) => count + 1);
    this.writes.next(write);
  }

  /**
   * A failed HTTP call is already logged by the trace interceptor, with its trace id and a level
   * that fits its status (a 409 before the database is set up is expected); anything else is not.
   */
  private logUnlessHttp(msg: string, label: string, error: unknown): void {
    if (error instanceof HttpErrorResponse) return;
    this.logger.error(msg, { label, err: error });
  }
}
