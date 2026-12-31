import { Injectable, effect, inject, signal, untracked, type Signal } from '@angular/core';
import type {
  BankConnection,
  ConnectionSyncState,
  SyncNowRequest,
  TanAnswerRequest,
} from '@malva/shared/contracts/bank-connections';
import { Observable, Subject, Subscription, defer, switchMap, tap, timer } from 'rxjs';
import { FinanceStore } from '../../core/finance/finance.store';
import { ApiService } from '../../core/services/api.service';
import { MeService } from '../../core/services/me.service';
import { type RequestFailure, requestFailureOf } from '../../core/utils/trace-id';
import { bankConnectionErrorOf } from './bank-connection-errors';

/** How often a running sync is polled. */
export const SYNC_POLL_MS = 1500;

/** What a connection shows between "Sync now" and the first answer of the poll. */
const STARTING: ConnectionSyncState = { running: true, run_id: null, challenge: null };

/**
 * The user's bank connections (`GET /api/bank-connections`) and the syncs this client follows.
 * A sync started here ("Sync now", the first sync after the setup, a TAN renewal) is polled every
 * {@link SYNC_POLL_MS} until it ends; then the list is reloaded and `runEnded` emits the
 * connection's id. Each poll and TAN answer takes a ticket, and an answer older than the last one
 * applied is dropped, so a slow poll can never put back a challenge that was already answered.
 * A sync's state is for owners and editors: nobody else follows one.
 */
@Injectable({ providedIn: 'root' })
export class BankConnectionsService {
  private readonly api = inject(ApiService);
  private readonly finance = inject(FinanceStore);
  private readonly me = inject(MeService);
  private readonly list = signal<readonly BankConnection[] | null>(null);
  private readonly states = signal<ReadonlyMap<number, ConnectionSyncState>>(
    new Map<number, ConnectionSyncState>(),
  );
  private readonly ended = new Subject<number>();
  private readonly watchers = new Map<number, Subscription>();
  private readonly issued = new Map<number, number>();
  private readonly applied = new Map<number, number>();
  /** Counts what may change the list, so that an answer from before is not taken for the latest. */
  private changes = 0;

  /** `null` until the first load. */
  readonly connections: Signal<readonly BankConnection[] | null> = this.list.asReadonly();
  /** The followed syncs that still run, by connection id. */
  readonly syncStates: Signal<ReadonlyMap<number, ConnectionSyncState>> = this.states.asReadonly();
  /** The last reload after a sync or a change failed; the list may be outdated. */
  readonly refreshError = signal<RequestFailure | null>(null);
  /** Emits a connection's id once its followed sync ended and the list was reloaded. */
  readonly runEnded: Observable<number> = this.ended.asObservable();

  constructor() {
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
        next: (): void => this.watch(id),
        error: (failure: unknown): void => {
          if (bankConnectionErrorOf(failure) === 'busy') this.watch(id);
        },
      }),
    );
  }

  /** Follows the connection's run until it ends; a no-op while it is followed already. */
  watch(id: number): void {
    if (!this.me.canEdit() || this.watchers.has(id)) return;
    if (!this.states().has(id)) this.setState(id, STARTING);
    this.schedule(id, 0);
  }

  /** Answers the open challenge of the connection's run; `{}` confirms a decoupled approval. */
  answerTan(id: number, request: TanAnswerRequest): Observable<ConnectionSyncState> {
    return defer((): Observable<ConnectionSyncState> => {
      const ticket: number = this.nextTicket(id);
      return this.api.answerBankConnectionSyncTan(id, request).pipe(
        tap((state: ConnectionSyncState): void => {
          this.apply(id, ticket, state);
          if (state.running) this.watch(id);
        }),
      );
    });
  }

  private unwatchAll(): void {
    for (const watcher of this.watchers.values()) watcher.unsubscribe();
    this.watchers.clear();
    this.states.set(new Map<number, ConnectionSyncState>());
  }

  private schedule(id: number, delayMs: number): void {
    let ticket = 0;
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
        error: (): void => this.finish(id),
      });
    this.watchers.set(id, subscription);
  }

  private nextTicket(id: number): number {
    const ticket: number = (this.issued.get(id) ?? 0) + 1;
    this.issued.set(id, ticket);
    return ticket;
  }

  private apply(id: number, ticket: number, state: ConnectionSyncState): void {
    if (ticket < (this.applied.get(id) ?? 0)) return;
    this.applied.set(id, ticket);
    if (state.running) this.setState(id, state);
    else this.finish(id);
  }

  private setState(id: number, state: ConnectionSyncState): void {
    this.states.update((states: ReadonlyMap<number, ConnectionSyncState>) =>
      new Map<number, ConnectionSyncState>(states).set(id, state),
    );
  }

  private finish(id: number): void {
    this.watchers.get(id)?.unsubscribe();
    this.watchers.delete(id);
    if (!this.states().has(id)) return;
    this.states.update((states: ReadonlyMap<number, ConnectionSyncState>) => {
      const next: Map<number, ConnectionSyncState> = new Map<number, ConnectionSyncState>(states);
      next.delete(id);
      return next;
    });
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
