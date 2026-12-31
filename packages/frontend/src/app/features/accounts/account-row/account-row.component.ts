import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { AccountRow, AccountType } from '@malva/shared/contracts/accounts';
import { FinanceStore } from '../../../core/finance/finance.store';
import type { TranslationKey } from '../../../core/models/translation.model';
import { LocaleService } from '../../../core/services/locale.service';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import { accountLabel } from '../../../core/utils/account-label';
import { type RequestFailure, traceIdOf } from '../../../core/utils/trace-id';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { ACCOUNT_TYPE_LABEL_KEYS } from '../../bank-connections/account-types';

/** The `<select>` value for "not set"; every other value is an `AccountType`. */
const UNSET = '';

/** Why the last type save failed. */
interface TypeFailure extends RequestFailure {
  readonly key: 'accounts.type.saveError' | 'accounts.type.conflict';
}

/**
 * One account in the list: a click chooses it, its type is set right here (a viewer only reads it).
 */
@Component({
  selector: 'app-account-row',
  templateUrl: './account-row.component.html',
  styleUrl: './account-row.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'listitem',
    class: 'account-card',
    '[class.account-card--chosen]': 'chosen()',
  },
  imports: [DatePipe, DecimalPipe, TraceIdComponent],
})
export class AccountRowComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  private readonly finance = inject(FinanceStore);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly canEdit = inject(MeService).canEdit;

  readonly account = input.required<AccountRow>();
  readonly chosen = input<boolean>(false);
  readonly choose = output<void>();

  protected readonly accountLabel: typeof accountLabel = accountLabel;
  protected readonly accountTypes: readonly AccountType[] = Object.keys(
    ACCOUNT_TYPE_LABEL_KEYS,
  ) as AccountType[];
  protected readonly typeLabelKeys: Record<AccountType, TranslationKey> = ACCOUNT_TYPE_LABEL_KEYS;
  protected readonly unset: string = UNSET;

  /** The select is disabled meanwhile, so no second write can race. */
  protected readonly saving = signal<boolean>(false);
  protected readonly failure = signal<TypeFailure | null>(null);

  protected changeType(event: Event): void {
    const select: HTMLSelectElement = event.target as HTMLSelectElement;
    const next: AccountType | null = select.value === UNSET ? null : (select.value as AccountType);
    this.failure.set(null);
    this.saving.set(true);
    this.finance
      .saveAccountType(this.account(), next)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.saving.set(false),
        error: (cause: unknown) => {
          this.saving.set(false);
          // The bound value did not change, so Angular would not put the old one back itself.
          select.value = this.account().type ?? UNSET;
          const conflict: boolean = cause instanceof HttpErrorResponse && cause.status === 409;
          this.failure.set({
            key: conflict ? 'accounts.type.conflict' : 'accounts.type.saveError',
            traceId: traceIdOf(cause),
          });
          if (conflict) this.finance.reload();
        },
      });
  }
}
