import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import { FilterStore } from '../../../core/finance/filter.store';
import { FinanceStore } from '../../../core/finance/finance.store';
import { LocaleService } from '../../../core/services/locale.service';
import { TranslationService } from '../../../core/services/translation.service';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import {
  periodIncomeAndExpenses,
  topExpenseCategories,
  totalBalancesByCurrency,
  type CurrencyBalance,
  type ExpenseEntry,
  type PeriodSummary,
} from '../overview-aggregations';

const TOP_COUNT = 5;

interface TopCategory {
  readonly name: string;
  readonly amount: number;
  /** Percent of the largest. */
  readonly share: number;
}

/** The overview's main panel: total balance, income and expenses, and where the money went. */
@Component({
  selector: 'app-cockpit',
  templateUrl: './cockpit.component.html',
  styleUrl: './cockpit.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, TraceIdComponent],
})
export class CockpitComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  private readonly finance = inject(FinanceStore);
  private readonly filter = inject(FilterStore);

  protected readonly error = this.finance.error;
  protected readonly loading = computed<boolean>(
    () => this.finance.loading() || !this.filter.periodReady(),
  );
  protected readonly period = computed<string>(
    () => this.filter.periodName() ?? this.filter.periodDates(),
  );

  protected readonly balances = computed<readonly CurrencyBalance[]>(() =>
    totalBalancesByCurrency(this.finance.accounts()),
  );
  protected readonly withoutBalance = computed<number>(
    () =>
      this.finance.accounts().filter((account: AccountRow): boolean => account.balance === null)
        .length,
  );

  protected readonly summary = computed<PeriodSummary>(() =>
    periodIncomeAndExpenses(this.finance.transactions(), {
      assignment: this.finance.categoryAssignment(),
      categoriesById: this.finance.categoriesById(),
      range: this.filter.range(),
    }),
  );

  protected readonly topCategories = computed<readonly TopCategory[]>(() => {
    const entries: readonly ExpenseEntry[] = topExpenseCategories(
      this.finance.transactions(),
      this.finance.categoryAssignment(),
      {
        range: this.filter.range(),
        topN: TOP_COUNT,
        categoriesById: this.finance.categoriesById(),
      },
    );
    return entries.map((entry: ExpenseEntry): TopCategory => ({
      name: this.nameOf(entry),
      amount: entry.amount,
      share: (entry.amount / entries[0].amount) * 100,
    }));
  });

  private nameOf(entry: ExpenseEntry): string {
    if ('uncategorised' in entry) return this.i18n.t('overview.uncategorised');
    return this.finance.categoryPathsById().get(entry.category.id) ?? entry.category.name;
  }
}
