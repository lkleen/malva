import { DecimalPipe, formatDate } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { withSubcategories } from '../../../core/finance/category-sums';
import { FilterStore } from '../../../core/finance/filter.store';
import { FinanceStore } from '../../../core/finance/finance.store';
import { type HistoryBucket, historyBuckets } from '../../../core/finance/history';
import { LocaleService } from '../../../core/services/locale.service';
import { TranslationService } from '../../../core/services/translation.service';
import { isSkippedInReports } from '../../../core/utils/category-report-flags';
import { toIsoDate } from '../../../core/utils/date-range';
import { PANEL_SCOPE } from '../panel-scope';

interface HistoryBar extends HistoryBucket {
  /** `December 2026`, or the year. */
  readonly name: string;
  /** `Dec`, or the year. */
  readonly shortName: string;
  /** Percent of the largest bar. */
  readonly incomeHeight: number;
  readonly expensesHeight: number;
}

/**
 * Income and expenses by month, of the accounts and the category in the view's `PANEL_SCOPE`. The months of the
 * period stand out; those before it are there to compare. Categories skipped in reports are left out,
 * unless one is chosen itself.
 */
@Component({
  selector: 'app-history-panel',
  templateUrl: './history-panel.component.html',
  styleUrl: './history-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe],
})
export class HistoryPanelComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  private readonly finance = inject(FinanceStore);
  private readonly filter = inject(FilterStore);
  protected readonly scope = inject(PANEL_SCOPE);

  private readonly transactions = computed<readonly TransactionRow[]>(() => {
    const assignment: ReadonlyMap<number, CategoryRow | null> =
      this.finance.categoryAssignment().byTransactionId;
    if (this.finance.loading()) return [];
    const excluded: ReadonlySet<number> = this.scope.excludedAccountIds();
    const chosen: number | 'none' | null = this.scope.category();
    const ids: ReadonlySet<number> | null =
      typeof chosen === 'number' ? withSubcategories(chosen, this.finance.categories()) : null;
    const byId: ReadonlyMap<number, CategoryRow> = this.finance.categoriesById();
    return this.finance.transactions().filter((row: TransactionRow): boolean => {
      if (excluded.has(row.account_id)) return false;
      const category: CategoryRow | null = assignment.get(row.id) ?? null;
      if (chosen === 'none') return category === null;
      if (ids !== null) return category !== null && ids.has(category.id);
      return category === null || !isSkippedInReports(category, byId);
    });
  });

  protected readonly bars = computed<readonly HistoryBar[]>(() => {
    if (!this.filter.periodReady()) return [];
    const buckets: readonly HistoryBucket[] = historyBuckets({
      transactions: this.transactions(),
      range: this.filter.range(),
      today: toIsoDate(new Date()),
    });
    const largest: number = Math.max(
      ...buckets.map((bucket: HistoryBucket) => Math.max(bucket.income, bucket.expenses)),
    );
    const height = (value: number): number => (largest > 0 ? (value / largest) * 100 : 0);
    return buckets.map((bucket: HistoryBucket): HistoryBar => ({
      ...bucket,
      name: this.nameOf(bucket.key, 'LLLL y'),
      shortName: this.nameOf(bucket.key, 'LLL'),
      incomeHeight: height(bucket.income),
      expensesHeight: height(bucket.expenses),
    }));
  });

  private readonly pointed = signal<string | null>(null);

  /** The bar whose figures are shown: the one pointed at, else the latest of the period. */
  protected readonly current = computed<HistoryBar | null>(() => {
    const bars: readonly HistoryBar[] = this.bars();
    return (
      bars.find((bar: HistoryBar): boolean => bar.key === this.pointed()) ??
      bars.filter((bar: HistoryBar): boolean => bar.inPeriod).at(-1) ??
      bars.at(-1) ??
      null
    );
  });

  protected point(key: string | null): void {
    this.pointed.set(key);
  }

  /** The arrow keys move along the bars; Tab reaches only the current one. */
  protected onKeydown(event: KeyboardEvent): void {
    const step: number = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0 || !(event.target instanceof HTMLElement)) return;
    event.preventDefault();
    const next: Element | null =
      step > 0 ? event.target.nextElementSibling : event.target.previousElementSibling;
    if (next instanceof HTMLElement) next.focus();
  }

  private nameOf(key: string, format: string): string {
    return key.length === 4 ? key : formatDate(`${key}-01`, format, this.locale());
  }
}
