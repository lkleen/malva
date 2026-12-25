import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type { DatePreset } from '@malva/shared/contracts/user-settings';
import { FilterStore } from '../../core/finance/filter.store';
import { FinanceStore } from '../../core/finance/finance.store';
import { LocaleService } from '../../core/services/locale.service';
import { TranslationService } from '../../core/services/translation.service';
import { accountLabel } from '../../core/utils/account-label';
import {
  periodIncomeAndExpenses,
  recentTransactions,
  topExpenseCategories,
  totalBalancesByCurrency,
  type CurrencyBalance,
  type ExpenseEntry,
  type PeriodSummary,
} from './overview-aggregations';
import { TraceIdComponent } from '../../shared/components/trace-id/trace-id.component';

@Component({
  selector: 'app-overview',
  templateUrl: './overview.component.html',
  styleUrl: './overview.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, RouterLink, TraceIdComponent],
})
export class OverviewComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  private readonly finance = inject(FinanceStore);
  private readonly filter = inject(FilterStore);

  protected readonly accountLabel: typeof accountLabel = accountLabel;
  protected readonly accounts = this.finance.accounts;
  protected readonly error = this.finance.error;
  protected readonly loading = computed<boolean>(
    () => this.finance.loading() || !this.filter.periodReady(),
  );

  /** The shared period's dates, led by the preset's name unless that only repeats the dates. */
  protected readonly periodText = computed<string>(() => {
    const preset: DatePreset | null = this.filter.selectedPreset();
    const dates: string = this.filter.periodText();
    if (preset === null || (preset.kind === 'fixed' && preset.name === null)) return dates;
    return `${this.filter.periodName()} · ${dates}`;
  });

  protected readonly balancesByCurrency = computed<CurrencyBalance[]>(() =>
    totalBalancesByCurrency(this.accounts()),
  );

  protected readonly excludedAccountsCount = computed<number>(
    () => this.accounts().filter((account: AccountRow): boolean => account.balance === null).length,
  );

  protected readonly periodSummary = computed<PeriodSummary>(() =>
    periodIncomeAndExpenses(this.finance.transactions(), {
      assignment: this.finance.categoryAssignment(),
      categoriesById: this.finance.categoriesById(),
      range: this.filter.range(),
    }),
  );

  protected readonly topCategories = computed<ExpenseEntry[]>(() =>
    topExpenseCategories(this.finance.transactions(), this.finance.categoryAssignment(), {
      range: this.filter.range(),
      topN: 5,
      categoriesById: this.finance.categoriesById(),
    }),
  );

  protected readonly recentRows = computed<readonly TransactionRow[]>(() =>
    recentTransactions(this.finance.transactions(), { range: this.filter.range(), count: 10 }),
  );

  protected categoryNameFor(item: ExpenseEntry): string {
    if ('uncategorised' in item) return this.i18n.t('overview.uncategorised');
    const path: string | undefined = this.finance.categoryPathsById().get(item.category.id);
    return path ?? item.category.name;
  }

  protected counterpartyOrPurpose(transaction: TransactionRow): string {
    const name: string = (transaction.counterparty_name ?? '').trim();
    if (name !== '') return name;
    const purpose: string = (transaction.purpose ?? '').trim();
    return purpose !== '' ? purpose : '—';
  }

  protected excludedAccountsKey(): string {
    return this.excludedAccountsCount() === 1
      ? 'overview.excludedAccountsOne'
      : 'overview.excludedAccountsMany';
  }

  protected isNegative(amount: number): boolean {
    return amount < 0;
  }

  protected isPositive(amount: number): boolean {
    return amount > 0;
  }

  protected magnitude(amount: number): number {
    return Math.abs(amount);
  }

  constructor() {
    this.finance.refresh();
  }
}
