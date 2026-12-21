import { LiveAnnouncer } from '@angular/cdk/a11y';
import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { AccountRow, AccountType } from '@malva/shared/contracts/accounts';
import type {
  BankConnection,
  BankConnectionPauseReason,
  ConnectionSyncState,
  SyncInterval,
} from '@malva/shared/contracts/bank-connections';
import { forkJoin } from 'rxjs';
import type { TranslationKey } from '../../core/models/translation.model';
import { accountLabel } from '../../core/utils/account-label';
import { ApiService } from '../../core/services/api.service';
import { LocaleService } from '../../core/services/locale.service';
import { MeService } from '../../core/services/me.service';
import { TranslationService } from '../../core/services/translation.service';
import { TraceIdComponent } from '../../shared/components/trace-id/trace-id.component';
import { type RequestFailure, requestFailureOf, traceIdOf } from '../../core/utils/trace-id';
import { ACCOUNT_TYPE_LABEL_KEYS } from '../bank-connections/account-types';
import { BankConnectionDialogs } from '../bank-connections/bank-connection-dialogs';
import {
  bankConnectionFailureOf,
  type BankConnectionFailure,
} from '../bank-connections/bank-connection-errors';
import { BankConnectionsService } from '../bank-connections/bank-connections.service';
import { ConnectionActionsComponent } from '../bank-connections/connection-actions/connection-actions.component';

/** The `<select>` value for "not set"; every other value is an `AccountType`. */
const UNSET = '';

const INTERVAL_LABEL_KEYS: Record<SyncInterval, TranslationKey> = {
  off: 'accounts.connections.interval.off',
  '6h': 'accounts.connections.interval.6h',
  daily: 'accounts.connections.interval.daily',
  weekly: 'accounts.connections.interval.weekly',
};

const PAUSE_LABEL_KEYS: Record<BankConnectionPauseReason, TranslationKey> = {
  'tan-required': 'accounts.connections.paused.tan',
  'consent-expired': 'accounts.connections.paused.tan',
  'pin-rejected': 'accounts.connections.paused.pin',
};

/** The accounts of one connection; `connection` is `null` for accounts without one. */
export interface AccountGroup {
  connection: BankConnection | null;
  accounts: AccountRow[];
}

/** The message of the last failed type save. */
interface TypeFailure extends RequestFailure {
  readonly key: 'accounts.type.saveError' | 'accounts.type.conflict';
}

@Component({
  selector: 'app-accounts',
  templateUrl: './accounts.component.html',
  styleUrl: './accounts.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConnectionActionsComponent, DatePipe, DecimalPipe, TraceIdComponent],
  providers: [BankConnectionDialogs],
})
export class AccountsComponent {
  private readonly api = inject(ApiService);
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  private readonly destroyRef = inject(DestroyRef);
  private readonly bankConnections = inject(BankConnectionsService);
  private readonly dialogs = inject(BankConnectionDialogs);
  private readonly announcer = inject(LiveAnnouncer);
  /** Demo mode has no bank connections, so nothing to add. */
  protected readonly isDemo = inject(MeService).isDemo;

  protected readonly accountLabel: typeof accountLabel = accountLabel;
  protected readonly accountTypes: readonly AccountType[] = Object.keys(
    ACCOUNT_TYPE_LABEL_KEYS,
  ) as AccountType[];
  protected readonly typeLabelKeys: Record<AccountType, TranslationKey> = ACCOUNT_TYPE_LABEL_KEYS;
  protected readonly unset: string = UNSET;
  protected readonly accounts = signal<AccountRow[]>([]);
  protected readonly connections = computed<readonly BankConnection[]>(
    () => this.bankConnections.connections() ?? [],
  );
  protected readonly syncStates = this.bankConnections.syncStates;
  /** Why "Sync now" (or what it started) failed, per connection id. */
  protected readonly syncFailures = signal<ReadonlyMap<number, BankConnectionFailure>>(
    new Map<number, BankConnectionFailure>(),
  );
  /** The runs whose challenge already opened the TAN dialog, so closing it does not reopen it. */
  private readonly promptedRuns: Set<string> = new Set<string>();
  protected readonly intervalLabelKeys: Record<SyncInterval, TranslationKey> = INTERVAL_LABEL_KEYS;
  protected readonly pauseLabelKeys: Record<BankConnectionPauseReason, TranslationKey> =
    PAUSE_LABEL_KEYS;
  /**
   * One group per connection in API order (also when it has no accounts), then the accounts
   * without a connection. Without any connection a single header-less group.
   */
  protected readonly groups = computed<AccountGroup[]>(() => {
    const accounts: AccountRow[] = this.accounts();
    const connections: readonly BankConnection[] = this.connections();
    const unlinked: AccountRow[] = accounts.filter(
      (account: AccountRow) => account.bank_connection_id === null,
    );
    const groups: AccountGroup[] = connections.map((connection: BankConnection) => ({
      connection,
      accounts: accounts.filter(
        (account: AccountRow) => account.bank_connection_id === connection.id,
      ),
    }));
    if (unlinked.length > 0) groups.push({ connection: null, accounts: unlinked });
    return groups;
  });
  protected readonly hasHeaders = computed<boolean>(() => this.connections().length > 0);
  protected readonly loading = signal(true);
  protected readonly error = signal<RequestFailure | null>(null);
  /** Accounts whose type is being saved; their select is disabled so no second write can race. */
  protected readonly savingIds = signal<ReadonlySet<number>>(new Set<number>());
  protected readonly typeMessage = signal<TypeFailure | null>(null);

  constructor() {
    this.load();
    this.bankConnections.runEnded
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((id: number): void => this.onRunEnded(id));
    effect((): void => {
      const states: ReadonlyMap<number, ConnectionSyncState> = this.syncStates();
      const connections: readonly BankConnection[] = this.connections();
      untracked((): void => this.promptForTan(states, connections));
    });
  }

  protected isSyncing(connection: BankConnection): boolean {
    return this.syncStates().has(connection.id);
  }

  protected syncNow(connection: BankConnection): void {
    this.setSyncFailure(connection.id, null);
    if (!connection.has_pin) {
      this.openTan(connection, true);
      return;
    }
    this.announcer.announce(
      this.i18n.t('accounts.connections.syncStarted', { bank: connection.bank_name }),
    );
    this.bankConnections
      .startSync(connection.id, {})
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        error: (cause: unknown): void => {
          const failure: BankConnectionFailure = bankConnectionFailureOf(cause);
          // The PIN was forgotten meanwhile: ask for it.
          if (failure.code === 'pin-required') {
            this.openTan({ ...connection, has_pin: false }, true);
            return;
          }
          // `busy`: the running sync is followed instead, nothing to tell.
          if (failure.code !== 'busy') this.setSyncFailure(connection.id, failure);
        },
      });
  }

  /** The paused notice's action: a sync that asks for the TAN (renewal). */
  protected renewTan(connection: BankConnection): void {
    this.setSyncFailure(connection.id, null);
    this.openTan(connection, true);
  }

  protected openSettings(connection: BankConnection, confirmRemove: boolean): void {
    this.dialogs
      .openSettings(connection, confirmRemove)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((): void => this.load());
  }

  protected addConnection(): void {
    this.dialogs
      .openWizard()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((id: number | undefined): void => {
        if (id === undefined) return;
        // The first sync started with the setup; follow it like "Sync now".
        this.bankConnections.watch(id);
        this.load();
      });
  }

  private openTan(connection: BankConnection, start: boolean): void {
    this.dialogs.openTan(connection, start).pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
  }

  /** A followed run asks for a TAN: open the dialog once per run. */
  private promptForTan(
    states: ReadonlyMap<number, ConnectionSyncState>,
    connections: readonly BankConnection[],
  ): void {
    for (const [id, state] of states) {
      if (state.challenge === null || state.run_id === null) continue;
      const run = `${id}:${state.run_id}`;
      if (this.promptedRuns.has(run)) continue;
      const connection: BankConnection | undefined = connections.find(
        (c: BankConnection): boolean => c.id === id,
      );
      // A new connection's first sync can ask before the list has it; the effect runs again then.
      if (connection === undefined) continue;
      this.promptedRuns.add(run);
      this.openTan(connection, false);
    }
  }

  private onRunEnded(id: number): void {
    this.reloadAccounts();
    const connection: BankConnection | undefined = this.connections().find(
      (c: BankConnection): boolean => c.id === id,
    );
    // Removed meanwhile: nothing to report.
    if (connection === undefined) return;
    const key: TranslationKey =
      connection.last_sync_status === 'ok'
        ? 'accounts.connections.syncDone'
        : 'accounts.connections.syncFailed';
    this.announcer.announce(this.i18n.t(key, { bank: connection.bank_name }));
  }

  private setSyncFailure(id: number, failure: BankConnectionFailure | null): void {
    this.syncFailures.update((failures: ReadonlyMap<number, BankConnectionFailure>) => {
      const next: Map<number, BankConnectionFailure> = new Map<number, BankConnectionFailure>(
        failures,
      );
      if (failure === null) next.delete(id);
      else next.set(id, failure);
      return next;
    });
  }

  protected changeType(account: AccountRow, event: Event): void {
    const select: HTMLSelectElement = event.target as HTMLSelectElement;
    const next: AccountType | null = select.value === UNSET ? null : (select.value as AccountType);
    this.typeMessage.set(null);
    this.setSaving(account.id, true);
    this.api
      .updateAccountType(account.id, { expected: account.type, next })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.setSaving(account.id, false);
          this.accounts.update((rows: AccountRow[]) =>
            rows.map((row: AccountRow) => (row.id === account.id ? { ...row, type: next } : row)),
          );
        },
        error: (failure: unknown) => {
          this.setSaving(account.id, false);
          // The bound value did not change, so Angular would not put the old one back itself.
          select.value = account.type ?? UNSET;
          if (failure instanceof HttpErrorResponse && failure.status === 409) {
            this.typeMessage.set({ key: 'accounts.type.conflict', traceId: traceIdOf(failure) });
            this.load();
            return;
          }
          this.typeMessage.set({ key: 'accounts.type.saveError', traceId: traceIdOf(failure) });
        },
      });
  }

  private setSaving(id: number, saving: boolean): void {
    this.savingIds.update((ids: ReadonlySet<number>) => {
      const updated: Set<number> = new Set<number>(ids);
      if (saving) updated.add(id);
      else updated.delete(id);
      return updated;
    });
  }

  private reloadAccounts(): void {
    this.api
      .getAccounts()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (accounts: AccountRow[]): void => this.accounts.set(accounts),
        error: (failure: unknown): void => this.error.set(requestFailureOf(failure)),
      });
  }

  private load(): void {
    forkJoin({ accounts: this.api.getAccounts(), connections: this.bankConnections.refresh() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result: { accounts: AccountRow[]; connections: readonly BankConnection[] }) => {
          this.accounts.set(result.accounts);
          this.loading.set(false);
        },
        error: (failure: unknown) => {
          this.error.set(requestFailureOf(failure));
          this.loading.set(false);
        },
      });
  }
}
