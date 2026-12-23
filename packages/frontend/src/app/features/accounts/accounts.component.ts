import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { AccountRow, AccountType } from '@malva/shared/contracts/accounts';
import type {
  BankConnection,
  BankConnectionPauseReason,
  SyncInterval,
} from '@malva/shared/contracts/bank-connections';
import { forkJoin } from 'rxjs';
import type { TranslationKey } from '../../core/models/translation.model';
import { accountLabel } from '../../core/utils/account-label';
import { ApiService } from '../../core/services/api.service';
import { LocaleService } from '../../core/services/locale.service';
import { TranslationService } from '../../core/services/translation.service';
import { TraceIdComponent } from '../../shared/components/trace-id/trace-id.component';
import { type RequestFailure, requestFailureOf, traceIdOf } from '../../core/utils/trace-id';

/** The label of each account type; a `Record` so a new `AccountType` cannot be forgotten here. */
const TYPE_LABEL_KEYS: Record<AccountType, TranslationKey> = {
  checking: 'accounts.type.checking',
  savings: 'accounts.type.savings',
  credit_card: 'accounts.type.credit_card',
  securities: 'accounts.type.securities',
  loan: 'accounts.type.loan',
  other: 'accounts.type.other',
};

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
  imports: [DatePipe, DecimalPipe, TraceIdComponent],
})
export class AccountsComponent {
  private readonly api = inject(ApiService);
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  private readonly destroyRef = inject(DestroyRef);

  protected readonly accountLabel: typeof accountLabel = accountLabel;
  protected readonly accountTypes: readonly AccountType[] = Object.keys(
    TYPE_LABEL_KEYS,
  ) as AccountType[];
  protected readonly typeLabelKeys: Record<AccountType, TranslationKey> = TYPE_LABEL_KEYS;
  protected readonly unset: string = UNSET;
  protected readonly accounts = signal<AccountRow[]>([]);
  protected readonly connections = signal<BankConnection[]>([]);
  protected readonly intervalLabelKeys: Record<SyncInterval, TranslationKey> = INTERVAL_LABEL_KEYS;
  protected readonly pauseLabelKeys: Record<BankConnectionPauseReason, TranslationKey> =
    PAUSE_LABEL_KEYS;
  /**
   * One group per connection in API order (also when it has no accounts), then the accounts
   * without a connection. Without any connection a single header-less group.
   */
  protected readonly groups = computed<AccountGroup[]>(() => {
    const accounts: AccountRow[] = this.accounts();
    const connections: BankConnection[] = this.connections();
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

  private load(): void {
    forkJoin({ accounts: this.api.getAccounts(), connections: this.api.getBankConnections() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result: { accounts: AccountRow[]; connections: BankConnection[] }) => {
          this.accounts.set(result.accounts);
          this.connections.set(result.connections);
          this.loading.set(false);
        },
        error: (failure: unknown) => {
          this.error.set(requestFailureOf(failure));
          this.loading.set(false);
        },
      });
  }
}
