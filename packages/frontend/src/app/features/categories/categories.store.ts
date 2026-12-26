import { Injectable, Signal, computed, inject, signal } from '@angular/core';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TaxSection, TaxTagCode } from '@malva/shared/contracts/tax-tags';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { type CategorySum, categorySums } from '../../core/finance/category-sums';
import { FilterStore } from '../../core/finance/filter.store';
import { FinanceStore } from '../../core/finance/finance.store';
import { TaxDataService } from '../../core/services/tax-data.service';
import { TaxSectionsService } from '../../core/services/tax-sections.service';
import { TaxTagsService } from '../../core/services/tax-tags.service';
import { effectiveTaxSection, type EffectiveTaxSection } from '../../core/tax/tax-sections';
import { type DateRange, isInRange } from '../../core/utils/date-range';
import { DataTableToolbarOutlet } from '../../shared/components/data-table/data-table-toolbar-outlet';
import type { RequestFailure } from '../../core/utils/trace-id';

/** What the categories view knows about each category besides its row. Provided by the view. */
@Injectable()
export class CategoriesStore {
  private readonly finance = inject(FinanceStore);
  private readonly filter = inject(FilterStore);
  private readonly taxTags = inject(TaxTagsService);
  private readonly taxSections = inject(TaxSectionsService);

  /**
   * Where in the toolbar the tree's own buttons go. Only the tree takes it: the view has other tables,
   * in its panels.
   */
  readonly toolbar: DataTableToolbarOutlet = new DataTableToolbarOutlet();

  /** The toolbar's search, which filters the tree. */
  readonly search = signal<string>('');

  /**
   * Each category's effective tax section, recomputed when the categories, tags or sections
   * change; `null` until the tags and sections are loaded.
   */
  readonly taxByCategoryId: Signal<ReadonlyMap<number, EffectiveTaxSection> | null> = computed(
    (): ReadonlyMap<number, EffectiveTaxSection> | null => {
      const tags: ReadonlyMap<number, TaxTagCode> | null = this.taxTags.tags();
      const sections: readonly TaxSection[] | null = this.taxSections.sections();
      if (tags === null || sections === null) return null;
      const sectionsByCode: ReadonlyMap<string, TaxSection> = new Map<string, TaxSection>(
        sections.map((s: TaxSection): [string, TaxSection] => [s.code, s]),
      );
      const categories: readonly CategoryRow[] = this.finance.categories();
      const byId: ReadonlyMap<number, CategoryRow> = new Map<number, CategoryRow>(
        categories.map((c: CategoryRow): [number, CategoryRow] => [c.id, c]),
      );
      return new Map<number, EffectiveTaxSection>(
        categories.map((c: CategoryRow): [number, EffectiveTaxSection] => [
          c.id,
          effectiveTaxSection({ category: c, byId, tags, sections: sectionsByCode }),
        ]),
      );
    },
  );

  /** The tax tags or sections could not be loaded; the "Tax section" column stays empty. */
  readonly taxError: Signal<RequestFailure | null> = inject(TaxDataService).error;

  /** The table shows its loading state until the tax tags and sections are loaded too. */
  readonly taxPending: Signal<boolean> = computed(
    (): boolean =>
      (this.taxTags.tags() === null || this.taxSections.sections() === null) &&
      this.taxError() === null,
  );

  /**
   * The transactions of the period per category, those of its subcategories included. A category
   * without any has no entry.
   */
  readonly sumsById = computed<ReadonlyMap<number, CategorySum>>(() => {
    const assignment: ReadonlyMap<number, CategoryRow | null> =
      this.finance.categoryAssignment().byTransactionId;
    if (this.finance.loading() || !this.filter.periodReady()) return new Map();
    const range: DateRange | null = this.filter.range();
    const byId = new Map<number, CategorySum>();
    const add = (sum: CategorySum): void => {
      if (sum.category !== null) byId.set(sum.category.id, sum);
      sum.children.forEach(add);
    };
    categorySums({
      transactions: this.finance
        .transactions()
        .filter(
          (row: TransactionRow): boolean => range === null || isInRange(row.booking_date, range),
        ),
      assignment,
      categories: this.finance.categories(),
    }).forEach(add);
    return byId;
  });
}
