import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { AccountRow, AccountType } from '@malva/shared/contracts/accounts';
import type { TranslationKey } from '../../core/models/translation.model';
import { accountLabel } from '../../core/utils/account-label';
import { ApiService } from '../../core/services/api.service';
import { LocaleService } from '../../core/services/locale.service';
import { TranslationService } from '../../core/services/translation.service';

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

type TypeMessage = 'accounts.type.saveError' | 'accounts.type.conflict';

@Component({
  selector: 'app-accounts',
  templateUrl: './accounts.component.html',
  styleUrl: './accounts.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, DecimalPipe],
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
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  /** Accounts whose type is being saved; their select is disabled so no second write can race. */
  protected readonly savingIds = signal<ReadonlySet<number>>(new Set<number>());
  protected readonly typeMessage = signal<TypeMessage | null>(null);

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
            this.typeMessage.set('accounts.type.conflict');
            this.load();
            return;
          }
          this.typeMessage.set('accounts.type.saveError');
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
    this.api
      .getAccounts()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (accounts: AccountRow[]) => {
          this.accounts.set(accounts);
          this.loading.set(false);
        },
        error: () => {
          this.error.set(true);
          this.loading.set(false);
        },
      });
  }
}
