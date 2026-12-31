import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { BankConnection, ConnectionSyncState } from '@malva/shared/contracts/bank-connections';
import type { TranslationKey } from '../../core/models/translation.model';
import { MeService } from '../../core/services/me.service';
import { TranslationService } from '../../core/services/translation.service';
import { bankConnectionFailureOf, type BankConnectionFailure } from './bank-connection-errors';
import { BankConnectionsService } from './bank-connections.service';

/** One sync that needs the user: a PIN to start it, or the bank's TAN. */
export interface SyncPrompt {
  readonly key: number;
  readonly connection: BankConnection;
  /**
   * `true`: start a sync ("Sync now" without a stored PIN, TAN renewal), asking for the PIN first
   * when none is stored. `false`: follow the run that is going and answer its challenge.
   */
  readonly start: boolean;
}

/**
 * The syncs as the user meets them, in every view: "Sync now", why it failed, and the prompts for
 * PIN and TAN, which `<app-tan-card>` shows. A followed run that asks for a TAN opens a prompt by
 * itself, once per run; {@link enterTan} brings a closed one back. Holds no PIN and no TAN.
 */
@Injectable({ providedIn: 'root' })
export class BankSyncs {
  private readonly bankConnections = inject(BankConnectionsService);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly i18n = inject(TranslationService);
  private readonly me = inject(MeService);

  private readonly waiting = signal<readonly SyncPrompt[]>([]);
  private readonly shownKey = signal<number | null>(null);
  private readonly failed = signal<ReadonlyMap<number, BankConnectionFailure>>(new Map());
  /** The runs whose challenge already opened a prompt, so closing it does not reopen it. */
  private readonly promptedRuns = new Set<string>();
  private nextKey = 0;

  /** The open prompts, at most one per connection. */
  readonly prompts = this.waiting.asReadonly();
  /** The prompt on screen; the others wait for their turn. */
  readonly current = computed<SyncPrompt | null>(() => {
    const prompts: readonly SyncPrompt[] = this.waiting();
    const key: number | null = this.shownKey();
    return prompts.find((prompt: SyncPrompt): boolean => prompt.key === key) ?? prompts[0] ?? null;
  });
  /** Set by a command of the user, cleared by the card once it has the focus. */
  readonly focusRequest = signal<boolean>(false);
  /** Why "Sync now" could not start, by connection id. */
  readonly failures = this.failed.asReadonly();

  constructor() {
    this.bankConnections.runEnded.subscribe((id: number): void => this.onRunEnded(id));
    effect((): void => {
      const states: ReadonlyMap<number, ConnectionSyncState> = this.bankConnections.syncStates();
      const connections: readonly BankConnection[] = this.bankConnections.connections() ?? [];
      untracked((): void => this.promptForTans(states, connections));
    });
    // Who may no longer sync is not asked for a PIN or TAN.
    effect((): void => {
      if (!this.me.canEdit()) untracked((): void => this.waiting.set([]));
    });
  }

  syncNow(connection: BankConnection): void {
    this.setFailure(connection.id, null);
    if (!connection.has_pin) {
      this.open(connection, true);
      return;
    }
    this.announce('accounts.connections.syncStarted', connection);
    this.bankConnections.startSync(connection.id, {}).subscribe({
      error: (cause: unknown): void => {
        const failure: BankConnectionFailure = bankConnectionFailureOf(cause);
        // The PIN was forgotten meanwhile: ask for it.
        if (failure.code === 'pin-required') this.open({ ...connection, has_pin: false }, true);
        // `busy`: the running sync is followed instead, nothing to tell.
        else if (failure.code !== 'busy') this.setFailure(connection.id, failure);
      },
    });
  }

  /** Shows the prompt of the running sync, or starts one, which asks the bank for a new TAN. */
  enterTan(connection: BankConnection): void {
    this.setFailure(connection.id, null);
    const running: boolean = this.bankConnections.syncStates().has(connection.id);
    const existing: SyncPrompt | undefined = this.promptOf(connection.id);
    if (running && existing !== undefined) this.show(existing.key);
    else this.open(connection, !running);
  }

  /** Brings a waiting prompt to the front. */
  show(key: number): void {
    this.shownKey.set(key);
    this.focusRequest.set(true);
  }

  close(key: number): void {
    this.waiting.update((prompts: readonly SyncPrompt[]) =>
      prompts.filter((prompt: SyncPrompt): boolean => prompt.key !== key),
    );
  }

  /** The connection was removed: nothing about it is left to show. */
  forget(connectionId: number): void {
    const prompt: SyncPrompt | undefined = this.promptOf(connectionId);
    if (prompt !== undefined) this.close(prompt.key);
    this.setFailure(connectionId, null);
  }

  private open(connection: BankConnection, start: boolean): void {
    const existing: SyncPrompt | undefined = this.promptOf(connection.id);
    if (existing !== undefined) this.close(existing.key);
    this.show(this.add(connection, start).key);
  }

  private add(connection: BankConnection, start: boolean): SyncPrompt {
    const prompt: SyncPrompt = { key: this.nextKey++, connection, start };
    // Whatever is on screen stays there.
    if (this.waiting().length === 0) this.shownKey.set(prompt.key);
    else this.shownKey.set(this.current()?.key ?? null);
    this.waiting.update((prompts: readonly SyncPrompt[]) => [...prompts, prompt]);
    return prompt;
  }

  private promptOf(connectionId: number): SyncPrompt | undefined {
    return this.waiting().find(
      (prompt: SyncPrompt): boolean => prompt.connection.id === connectionId,
    );
  }

  /** A followed run asks for a TAN: open a prompt once per run, without taking the focus. */
  private promptForTans(
    states: ReadonlyMap<number, ConnectionSyncState>,
    connections: readonly BankConnection[],
  ): void {
    for (const [id, state] of states) {
      if (state.challenge === null || state.run_id === null) continue;
      const run = `${id}:${state.run_id}`;
      if (this.promptedRuns.has(run)) continue;
      const connection: BankConnection | undefined = connections.find(
        (candidate: BankConnection): boolean => candidate.id === id,
      );
      // A new connection's first sync can ask before the list has it; the effect runs again then.
      if (connection === undefined) continue;
      this.promptedRuns.add(run);
      if (this.promptOf(id) === undefined) this.add(connection, false);
      this.announce('statusFooter.bank.tan', connection);
    }
  }

  private onRunEnded(id: number): void {
    const connection: BankConnection | undefined = this.bankConnections
      .connections()
      ?.find((candidate: BankConnection): boolean => candidate.id === id);
    // Removed meanwhile: nothing to report.
    if (connection === undefined) return;
    this.announce(
      connection.last_sync_status === 'ok'
        ? 'accounts.connections.syncDone'
        : 'accounts.connections.syncFailed',
      connection,
    );
  }

  private announce(key: TranslationKey, connection: BankConnection): void {
    void this.announcer.announce(this.i18n.t(key, { bank: connection.bank_name }));
  }

  private setFailure(id: number, failure: BankConnectionFailure | null): void {
    this.failed.update((failures: ReadonlyMap<number, BankConnectionFailure>) => {
      const next = new Map<number, BankConnectionFailure>(failures);
      if (failure === null) next.delete(id);
      else next.set(id, failure);
      return next;
    });
  }
}
