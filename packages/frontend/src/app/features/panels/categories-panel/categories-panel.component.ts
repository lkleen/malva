import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { type CategorySum, categorySums } from '../../../core/finance/category-sums';
import { FilterStore } from '../../../core/finance/filter.store';
import { FinanceStore } from '../../../core/finance/finance.store';
import { LocaleService } from '../../../core/services/locale.service';
import { TranslationService } from '../../../core/services/translation.service';
import { type DateRange, isInRange } from '../../../core/utils/date-range';
import { CategorySwatchComponent } from '../../../shared/components/category-swatch/category-swatch.component';

/**
 * The categories with the sums of the period and the ticked accounts. A click shows only the
 * transactions of that category and its subcategories, a second one shows all again. The search does
 * not change the sums: they are what a category amounts to, not what is found in it.
 */
@Component({
  selector: 'app-categories-panel',
  templateUrl: './categories-panel.component.html',
  styleUrl: './categories-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CategorySwatchComponent, DecimalPipe, NgTemplateOutlet],
})
export class CategoriesPanelComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  protected readonly filter = inject(FilterStore);
  private readonly finance = inject(FinanceStore);

  private readonly expanded = signal<ReadonlySet<number>>(new Set());

  protected readonly sums = computed<readonly CategorySum[]>(() => {
    const assignment: ReadonlyMap<number, CategoryRow | null> =
      this.finance.categoryAssignment().byTransactionId;
    if (this.finance.loading()) return [];
    const range: DateRange | null = this.filter.range();
    const excluded: ReadonlySet<number> = this.filter.excludedAccountIds();
    return categorySums({
      transactions: this.finance
        .transactions()
        .filter(
          (row: TransactionRow): boolean =>
            !excluded.has(row.account_id) && (range === null || isInRange(row.booking_date, range)),
        ),
      assignment,
      categories: this.finance.categories(),
    });
  });

  protected readonly invalidPatternNames = computed<string>(() =>
    this.finance
      .categoryAssignment()
      .invalidPatterns.map((category: CategoryRow): string => category.name)
      .join(', '),
  );

  protected keyOf(sum: CategorySum): number | 'none' {
    return sum.category?.id ?? 'none';
  }

  protected nameOf(sum: CategorySum): string {
    return sum.category?.name ?? this.i18n.t('categoriesPanel.unassigned');
  }

  protected colorOf(sum: CategorySum): string | null {
    if (sum.category === null) return null;
    return this.finance.categoryColorsById().get(sum.category.id) ?? null;
  }

  protected isExpanded(sum: CategorySum): boolean {
    return sum.category !== null && this.expanded().has(sum.category.id);
  }

  protected toggleExpanded(sum: CategorySum): void {
    if (sum.category === null) throw new Error('only categories have subcategories');
    const next = new Set<number>(this.expanded());
    if (!next.delete(sum.category.id)) next.add(sum.category.id);
    this.expanded.set(next);
  }

  protected toggleFilter(sum: CategorySum): void {
    const key: number | 'none' = this.keyOf(sum);
    this.filter.category.set(this.filter.category() === key ? null : key);
  }
}
