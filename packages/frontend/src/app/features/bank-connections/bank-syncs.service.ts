import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  Injectable,
  type WritableSignal,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import type {
  BankConnection,
  ConnectionSyncState,
  SyncNowRequest,
  TanAnswerRequest,
} from '@malva/shared/contracts/bank-connections';
import type { TranslationKey } from '../../core/models/translation.model';
import { ClockService } from '../../core/services/clock.service';
import { MeService } from '../../core/services/me.service';
import { TranslationService } from '../../core/services/translation.service';
import { bankConnectionFailureOf, type BankConnectionFailure } from './bank-connection-errors';
import { type ConnectionStatus, connectionStatus, needsUser } from './bank-status';
import { BankConnectionsService } from './bank-connections.service';

/**
 * The syncs as the user meets them, in every view: "Sync now", the answer to a TAN request, why
 * either failed, and whether a connection waits for the user. The sync panel shows all of it. A run
 * that asks for a TAN is announced once; it neither takes the focus nor changes what is on screen.
 * Holds no PIN and no TAN. Requests run on when the panel is closed.
 */
@Injectable({ providedIn: 'root' })
export class BankSyncs {
  private readonly bankConnections = inject(BankConnectionsService);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly i18n = inject(TranslationService);
  private readonly me = inject(MeService);
  private readonly clock = inject(ClockService);

  private readonly failed = signal<ReadonlyMap<number, BankConnectionFailure>>(new Map());
  private readonly begun = signal<ReadonlySet<number>>(new Set());
  private readonly answered = signal<ReadonlySet<number>>(new Set());
  /** The connections whose sync waits for a PIN, and whether one was stored when it was asked for. */
  private readonly pinRequests = signal<ReadonlyMap<number, boolean>>(new Map());
  /** The runs whose challenge was announced already. */
  private readonly announcedRuns = new Set<string>();
  /** The connections that were busy and whose running sync has been seen since. */
  private readonly busySeen = new Set<number>();

  /** Why a sync could not start, or a TAN was not taken, by connection id. */
  readonly failures = this.failed.asReadonly();
  /** The connections whose sync is about to start. */
  readonly starting = this.begun.asReadonly();
  /** The connections whose TAN answer is on its way. */
  readonly answering = this.answered.asReadonly();

  /** Whether a connection waits for a PIN or a TAN of this user. */
  readonly needsUser = computed<boolean>(
    () =>
      this.me.canEdit() &&
      (this.bankConnections.connections() ?? []).some((connection: BankConnection): boolean =>
        needsUser(this.statusOf(connection)),
      ),
  );

  constructor() {
    this.bankConnections.runEnded.subscribe((id: number): void => this.onRunEnded(id));
    effect((): void => {
      const states: ReadonlyMap<number, ConnectionSyncState> = this.bankConnections.syncStates();
      const connections: readonly BankConnection[] = this.bankConnections.connections() ?? [];
      untracked((): void => this.noticeRuns(states, connections));
    });
    // Who may no longer sync is not asked for a PIN or TAN.
    effect((): void => {
      if (this.me.canEdit()) return;
      untracked((): void => {
        this.pinRequests.set(new Map());
        this.failed.set(new Map());
      });
    });
  }

  /** Reads signals, so a template or `computed` that calls it follows every change. */
  statusOf(connection: BankConnection): ConnectionStatus {
    return connectionStatus(
      connection,
      {
        state: this.bankConnections.syncStates().get(connection.id),
        asksPin: this.asksPin(connection),
      },
      this.clock.now(),
    );
  }

  /** Whether a sync of the connection waits for its PIN. Storing one answers that, too. */
  asksPin(connection: BankConnection): boolean {
    const hadPin: boolean | undefined = this.pinRequests().get(connection.id);
    return hadPin !== undefined && (hadPin || !connection.has_pin);
  }

  isSyncing(connection: BankConnection): boolean {
    return this.begun().has(connection.id) || this.bankConnections.syncStates().has(connection.id);
  }

  /** Starts a sync, or asks for the PIN when none is stored. Nothing to do while one is going. */
  syncNow(connection: BankConnection): void {
    if (this.isSyncing(connection)) return;
    this.setFailure(connection.id, null);
    if (connection.has_pin) this.start(connection, {});
    else this.askPin(connection.id, false);
  }

  /** Starts the sync that waits for the PIN. The PIN is sent and not kept. */
  syncWithPin(connection: BankConnection, pin: string): void {
    if (this.isSyncing(connection)) return;
    this.setFailure(connection.id, null);
    this.start(connection, { pin });
  }

  /** The user does not want to enter the PIN now. */
  cancelPin(connectionId: number): void {
    this.dropPinRequest(connectionId);
    this.setFailure(connectionId, null);
  }

  /** Answers the open challenge; `{}` confirms an approval in the app. */
  answerTan(connectionId: number, request: TanAnswerRequest): void {
    if (this.answered().has(connectionId)) return;
    this.setFailure(connectionId, null);
    this.answered.update((ids: ReadonlySet<number>) => new Set<number>(ids).add(connectionId));
    this.bankConnections.answerTan(connectionId, request).subscribe({
      next: (): void => this.without(this.answered, connectionId),
      error: (cause: unknown): void => {
        this.without(this.answered, connectionId);
        this.setFailure(connectionId, bankConnectionFailureOf(cause));
      },
    });
  }

  /** The connection was removed: nothing about it is left to show. */
  forget(connectionId: number): void {
    this.bankConnections.forget(connectionId);
    this.cancelPin(connectionId);
  }

  private start(connection: BankConnection, request: SyncNowRequest): void {
    const { id }: BankConnection = connection;
    this.dropPinRequest(id);
    this.busySeen.delete(id);
    this.begun.update((ids: ReadonlySet<number>) => new Set<number>(ids).add(id));
    this.announce('bankConnections.sync.started', connection);
    this.bankConnections.startSync(id, request).subscribe({
      next: (): void => this.without(this.begun, id),
      error: (cause: unknown): void => {
        this.without(this.begun, id);
        this.onRefused(connection, bankConnectionFailureOf(cause));
      },
    });
  }

  private onRefused(connection: BankConnection, failure: BankConnectionFailure): void {
    this.setFailure(connection.id, failure);
    if (failure.code === 'pin-rejected') this.askPin(connection.id, connection.has_pin);
    if (failure.code === 'pin-required') {
      this.askPin(connection.id, false);
      // The PIN was forgotten meanwhile, and the settings changed with it.
      if (connection.has_pin) {
        this.bankConnections.store({ ...connection, has_pin: false });
        this.bankConnections.reload();
      }
    }
  }

  private noticeRuns(
    states: ReadonlyMap<number, ConnectionSyncState>,
    connections: readonly BankConnection[],
  ): void {
    for (const [id, state] of states) {
      if (state.run_id === null) continue;
      if (this.failed().get(id)?.code === 'busy') this.busySeen.add(id);
      if (state.challenge === null) continue;
      const run: string = `${id}:${state.run_id}`;
      if (this.announcedRuns.has(run)) continue;
      const connection: BankConnection | undefined = connections.find(
        (candidate: BankConnection): boolean => candidate.id === id,
      );
      // A new connection's first sync can ask before the list has it; the effect runs again then.
      if (connection === undefined) continue;
      this.announcedRuns.add(run);
      this.announce('statusFooter.bank.tan', connection);
    }
  }

  private onRunEnded(id: number): void {
    // Busy with something else than a sync: that one did not end, and the reason stays.
    if (this.failed().get(id)?.code === 'busy' && !this.busySeen.delete(id)) return;
    // The run's own messages say how it ended.
    this.setFailure(id, null);
    const connection: BankConnection | undefined = this.bankConnections
      .connections()
      ?.find((candidate: BankConnection): boolean => candidate.id === id);
    // Removed meanwhile: nothing to report.
    if (connection === undefined) return;
    this.announce(
      connection.last_sync_status === 'ok'
        ? 'bankConnections.sync.finished'
        : 'bankConnections.sync.unfinished',
      connection,
    );
  }

  private announce(key: TranslationKey, connection: BankConnection): void {
    void this.announcer.announce(this.i18n.t(key, { bank: connection.bank_name }));
  }

  private askPin(id: number, hadPin: boolean): void {
    if (!this.me.canEdit()) return;
    this.pinRequests.update((requests: ReadonlyMap<number, boolean>) =>
      new Map<number, boolean>(requests).set(id, hadPin),
    );
  }

  private dropPinRequest(id: number): void {
    this.pinRequests.update((requests: ReadonlyMap<number, boolean>) => {
      const next: Map<number, boolean> = new Map<number, boolean>(requests);
      next.delete(id);
      return next;
    });
  }

  private without(ids: WritableSignal<ReadonlySet<number>>, id: number): void {
    ids.update((all: ReadonlySet<number>) => {
      const next: Set<number> = new Set<number>(all);
      next.delete(id);
      return next;
    });
  }

  private setFailure(id: number, failure: BankConnectionFailure | null): void {
    // An answer that arrives after the role was lost must not show anything again.
    if (failure !== null && !this.me.canEdit()) return;
    this.failed.update((failures: ReadonlyMap<number, BankConnectionFailure>) => {
      const next: Map<number, BankConnectionFailure> = new Map<number, BankConnectionFailure>(
        failures,
      );
      if (failure === null) next.delete(id);
      else next.set(id, failure);
      return next;
    });
  }
}
