import {
  DestroyRef,
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
  type Signal,
} from '@angular/core';
import type {
  BankConnection,
  ConnectionSyncState,
  SyncNowRequest,
  TanAnswerRequest,
} from '@malva/shared/contracts/bank-connections';
import { Observable, Subject, Subscription, defer, finalize, switchMap, tap, timer } from 'rxjs';
import { FinanceStore } from '../../core/finance/finance.store';
import { ApiService } from '../../core/services/api.service';
import { MeService } from '../../core/services/me.service';
import { type RequestFailure, requestFailureOf } from '../../core/utils/trace-id';
import { bankConnectionErrorOf } from './bank-connection-errors';

/** How often a running sync is polled. */
export const SYNC_POLL_MS = 1500;

/** What a connection shows between "Sync now" and the first answer of the poll. */
const STARTING: ConnectionSyncState = {
  running: true,
  run_id: null,
  challenge: null,
  messages: [],
};

/** A copy of `map` with `key` set to `value`, or without `key` for `undefined`. */
function withEntry<V>(
  map: ReadonlyMap<number, V>,
  key: number,
  value: V | undefined,
): Map<number, V> {
  const next: Map<number, V> = new Map<number, V>(map);
  if (value === undefined) next.delete(key);
  else next.set(key, value);
  return next;
}

/**
 * The user's bank connections (`GET /api/bank-connections`) and the syncs this client follows.
 * A sync started here ("Sync now", the first sync after the setup, a TAN renewal) is polled every
 * {@link SYNC_POLL_MS} until it ends; then the list is reloaded and `runEnded` emits the
 * connection's id. The state of an ended run stays, for its messages; {@link loadState} asks for the
 * last run of a connection and follows one that is going. Each request takes a ticket, and an answer
 * older than the last one applied is dropped, so a slow poll can never put back a challenge that was
 * already answered, nor the run before the current one. Starting a run, removing a connection and
 * losing the role take a ticket, too: whatever was asked before is stale.
 * A sync's state is for owners and editors: nobody else asks for one.
 */
@Injectable({ providedIn: 'root' })
export class BankConnectionsService {
  private readonly api = inject(ApiService);
  private readonly finance = inject(FinanceStore);
  private readonly me = inject(MeService);
  private readonly list = signal<readonly BankConnection[] | null>(null);
  private readonly states = signal<ReadonlyMap<number, ConnectionSyncState>>(new Map());
  private readonly stateErrors = signal<ReadonlyMap<number, RequestFailure>>(new Map());
  private readonly ended = new Subject<number>();
  private readonly watchers = new Map<number, Subscription>();
  /** The requests of {@link loadState} on their way. */
  private readonly loads = new Map<number, Subscription>();
  /** Ids are never reused, so nothing that answers late can bring one of these back. */
  private readonly removed = new Set<number>();
  private readonly issued = new Map<number, number>();
  private readonly applied = new Map<number, number>();
  /** Counts what may change the list, so that an answer from before is not taken for the latest. */
  private changes = 0;

  /** `null` until the first load. */
  readonly connections: Signal<readonly BankConnection[] | null> = this.list.asReadonly();
  /** The followed syncs that still run, by connection id. */
  readonly syncStates: Signal<ReadonlyMap<number, ConnectionSyncState>> = computed(
    () =>
      new Map<number, ConnectionSyncState>(
        [...this.states()].filter(
          ([, state]: [number, ConnectionSyncState]): boolean => state.running,
        ),
      ),
  );
  /** The last known state of each connection's sync, running or ended, by connection id. */
  readonly latestStates: Signal<ReadonlyMap<number, ConnectionSyncState>> =
    this.states.asReadonly();
  /** Why the state of a connection's sync could not be loaded, by connection id. */
  readonly stateFailures: Signal<ReadonlyMap<number, RequestFailure>> =
    this.stateErrors.asReadonly();
  /** The last reload after a sync or a change failed; the list may be outdated. */
  readonly refreshError = signal<RequestFailure | null>(null);
  /** Emits a connection's id once its followed sync ended and the list was reloaded. */
  readonly runEnded: Observable<number> = this.ended.asObservable();

  constructor() {
    // Nothing may be polled for an app that is gone.
    inject(DestroyRef).onDestroy((): void => {
      for (const request of [...this.watchers.values(), ...this.loads.values()]) {
        request.unsubscribe();
      }
    });
    effect((): void => {
      if (!this.me.canEdit()) untracked((): void => this.unwatchAll());
    });
  }

  refresh(): Observable<readonly BankConnection[]> {
    return defer((): Observable<readonly BankConnection[]> => {
      const change: number = ++this.changes;
      return this.api.getBankConnections().pipe(
        tap((connections: readonly BankConnection[]): void => {
          // A later request, or a save, knows better.
          if (change !== this.changes) return;
          this.list.set(connections);
          this.refreshError.set(null);
        }),
      );
    });
  }

  /** Brings the list up to date after a change; a failure shows through {@link refreshError}. */
  reload(): void {
    this.refresh().subscribe({
      error: (cause: unknown): void => this.refreshError.set(requestFailureOf(cause)),
    });
  }

  /** Takes over a connection as the server answered it after a save. */
  store(saved: BankConnection): void {
    this.changes += 1;
    this.list.update((connections: readonly BankConnection[] | null) => {
      if (connections === null) throw new Error('the bank connections are not loaded');
      return connections.map((connection: BankConnection): BankConnection =>
        connection.id === saved.id ? saved : connection,
      );
    });
  }

  /** The connection as last loaded; throws when it is not in the list. */
  connection(id: number): BankConnection {
    const found: BankConnection | undefined = this.list()?.find(
      (connection: BankConnection): boolean => connection.id === id,
    );
    if (found === undefined) throw new Error(`bank connection ${id} is not loaded`);
    return found;
  }

  /**
   * "Sync now": starts a run and follows it. On `409 busy` a run is already going, so that one is
   * followed instead; the error still reaches the caller.
   */
  startSync(id: number, request: SyncNowRequest): Observable<void> {
    return this.api.syncBankConnection(id, request).pipe(
      tap({
        next: (): void => this.follow(id),
        error: (failure: unknown): void => {
          if (bankConnectionErrorOf(failure) === 'busy') this.watch(id);
        },
      }),
    );
  }

  /** Follows the connection's run until it ends; a no-op while it is followed already. */
  watch(id: number): void {
    if (!this.watchers.has(id)) this.follow(id);
  }

  /** Asks once for the connection's last run, and follows it when it is still going. */
  loadState(id: number): void {
    if (!this.mayFollow(id) || this.watchers.has(id) || this.loads.has(id)) return;
    const ticket: number = this.nextTicket(id);
    const request: Subscription = new Subscription();
    this.loads.set(id, request);
    request.add(
      this.api
        .getBankConnectionSync(id)
        .pipe(finalize((): void => void this.loads.delete(id)))
        .subscribe({
          next: (state: ConnectionSyncState): void => {
            if (this.apply(id, ticket, state) && state.running) this.schedule(id, SYNC_POLL_MS);
          },
          error: (cause: unknown): void => this.failState(id, ticket, cause),
        }),
    );
  }

  /** The connection was removed: stops everything about it. */
  forget(id: number): void {
    this.removed.add(id);
    this.drop(id);
  }

  /** Answers the open challenge of the connection's run; `{}` confirms a decoupled approval. */
  answerTan(id: number, request: TanAnswerRequest): Observable<ConnectionSyncState> {
    return defer((): Observable<ConnectionSyncState> => {
      const ticket: number = this.nextTicket(id);
      return this.api.answerBankConnectionSyncTan(id, request).pipe(
        tap((state: ConnectionSyncState): void => {
          if (this.apply(id, ticket, state) && state.running) this.watch(id);
        }),
      );
    });
  }

  private mayFollow(id: number): boolean {
    return this.me.canEdit() && !this.removed.has(id);
  }

  private unwatchAll(): void {
    for (const id of new Set<number>([...this.issued.keys(), ...this.states().keys()])) {
      this.drop(id);
    }
  }

  private drop(id: number): void {
    this.supersede(id);
    this.states.update((states) => withEntry(states, id, undefined));
    this.stateErrors.update((errors) => withEntry(errors, id, undefined));
  }

  /** Follows a run that has just started, whatever is known about an earlier one. */
  private follow(id: number): void {
    if (!this.mayFollow(id)) return;
    this.supersede(id);
    this.setState(id, STARTING);
    this.schedule(id, 0);
  }

  /** Ends every request about the connection's sync, and makes an answer still to come stale. */
  private supersede(id: number): void {
    this.watchers.get(id)?.unsubscribe();
    this.watchers.delete(id);
    this.loads.get(id)?.unsubscribe();
    this.applied.set(id, this.nextTicket(id));
  }

  private schedule(id: number, delayMs: number): void {
    let ticket: number = 0;
    const subscription: Subscription = timer(delayMs)
      .pipe(
        switchMap((): Observable<ConnectionSyncState> => {
          ticket = this.nextTicket(id);
          return this.api.getBankConnectionSync(id);
        }),
      )
      .subscribe({
        next: (state: ConnectionSyncState): void => {
          this.apply(id, ticket, state);
          // `apply` ends the watch when the run is over; only a live watch polls again.
          if (this.watchers.get(id) === subscription) this.schedule(id, SYNC_POLL_MS);
        },
        error: (cause: unknown): void => this.failState(id, ticket, cause),
      });
    this.watchers.set(id, subscription);
  }

  private nextTicket(id: number): number {
    const ticket: number = (this.issued.get(id) ?? 0) + 1;
    this.issued.set(id, ticket);
    return ticket;
  }

  /** Takes over an answer; `false` when it is stale. */
  private apply(id: number, ticket: number, state: ConnectionSyncState): boolean {
    if (!this.mayFollow(id) || ticket < (this.applied.get(id) ?? 0)) return false;
    this.applied.set(id, ticket);
    if (state.running) this.setState(id, state);
    else this.finish(id, state);
    return true;
  }

  /**
   * The progress of a sync could not be loaded. Its messages so far stay; whether it still runs is
   * not known, so it is no longer shown as running.
   */
  private failState(id: number, ticket: number, cause: unknown): void {
    if (!this.mayFollow(id) || ticket < (this.applied.get(id) ?? 0)) return;
    this.applied.set(id, ticket);
    const known: ConnectionSyncState | undefined = this.states().get(id);
    if (known !== undefined) this.finish(id, { ...known, running: false, challenge: null });
    this.stateErrors.update((errors) => withEntry(errors, id, requestFailureOf(cause)));
  }

  private setState(id: number, state: ConnectionSyncState): void {
    this.states.update((states) => withEntry(states, id, state));
    this.stateErrors.update((errors) => withEntry(errors, id, undefined));
  }

  private finish(id: number, state: ConnectionSyncState): void {
    this.watchers.get(id)?.unsubscribe();
    this.watchers.delete(id);
    const wasRunning: boolean = this.states().get(id)?.running === true;
    this.setState(id, state);
    if (!wasRunning) return;
    // The run may have added transactions and changed balances.
    this.finance.reloadIfUsed();
    // Top level of a background chain: a failed reload is shown through `refreshError`.
    this.refresh().subscribe({
      next: (): void => this.ended.next(id),
      error: (cause: unknown): void => {
        this.refreshError.set(requestFailureOf(cause));
        this.ended.next(id);
      },
    });
  }
}
