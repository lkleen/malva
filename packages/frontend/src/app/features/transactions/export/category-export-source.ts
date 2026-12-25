import { Injectable, type Signal, computed, inject } from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TaxSection, TaxTagCode } from '@malva/shared/contracts/tax-tags';
import type { TableViewId } from '@malva/shared/contracts/user-settings';
import { FinanceStore } from '../../../core/finance/finance.store';
import { TaxDataService } from '../../../core/services/tax-data.service';
import { TaxSectionsService } from '../../../core/services/tax-sections.service';
import { TaxTagsService } from '../../../core/services/tax-tags.service';
import { TranslationService } from '../../../core/services/translation.service';
import { effectiveTaxSection } from '../../../core/tax/tax-sections';
import { accountLabel } from '../../../core/utils/account-label';
import type { RequestFailure } from '../../../core/utils/trace-id';
import {
  colDef,
  type DataTableColDef,
  type DataTableVisibleColDef,
} from '../../../shared/components/data-table/data-table.model';
import { TransactionsStore } from '../transactions.store';
import { buildCategoryExport, maxCategoryDepth } from './category-export';
import {
  buildCategoryReport,
  filterReportByTaxSections,
  type CategoryReportRow,
} from './category-report';
import type { ExportDocument, ExportOptions, ExportScope } from './export.model';
import type { ExportSource } from './export-source';

/**
 * The export by category: the category tree with sums per category (over its subcategories) and the
 * transactions as leaves, over the transactions that pass the view's filters.
 */
@Injectable()
export class CategoryExportSource implements ExportSource {
  private readonly store = inject(TransactionsStore);
  private readonly finance = inject(FinanceStore);
  private readonly i18n = inject(TranslationService);
  private readonly taxTags = inject(TaxTagsService);
  private readonly taxSectionList = inject(TaxSectionsService);
  private readonly taxData = inject(TaxDataService);

  readonly view: TableViewId = 'transactions-by-category';

  private readonly rows = computed<readonly CategoryReportRow[]>(() =>
    buildCategoryReport({
      transactions: this.store.filteredTransactions(),
      assignment: this.finance.categoryAssignment().byTransactionId,
      categories: this.finance.categories(),
    }),
  );

  readonly maxDepth: Signal<number> = computed((): number => maxCategoryDepth(this.rows()));
  readonly taxSections: Signal<readonly TaxSection[] | null> = computed(
    (): readonly TaxSection[] | null =>
      this.taxTags.tags() === null ? null : this.taxSectionList.sections(),
  );
  readonly taxSectionsError: Signal<RequestFailure | null> = this.taxData.error;

  // Lambdas read signals when the export calls them, so the array is built once.
  private readonly columns: readonly DataTableColDef<CategoryReportRow>[] = [
    colDef<CategoryReportRow, string | null>({
      colId: 'name',
      headerKey: 'transactions.byCategory.colName',
      valueGetter: (row) => {
        if (row.kind === 'transaction') return row.transaction.counterparty_name;
        return row.category === null
          ? this.i18n.t('transactions.byCategory.unassigned')
          : row.category.name;
      },
    }),
    this.textColumn('booking_date', 'transactions.colDate'),
    this.amountColumn('amount', 'transactions.byCategory.colAmount', (amount) => amount),
    this.textColumn('purpose', 'transactions.colPurpose'),
    this.amountColumn('income', 'transactions.byCategory.colIncome', (amount) =>
      amount > 0 ? amount : null,
    ),
    this.amountColumn('expenses', 'transactions.byCategory.colExpenses', (amount) =>
      amount < 0 ? amount : null,
    ),
    colDef<CategoryReportRow, string | null>({
      colId: 'konto',
      headerKey: 'transactions.byCategory.colAccount',
      valueGetter: (row) => {
        if (row.kind === 'category') return null;
        const account: AccountRow | undefined = this.finance
          .accountsById()
          .get(row.transaction.account_id);
        if (!account) {
          throw new Error(
            `transaction ${row.transaction.id}: account ${row.transaction.account_id} is not loaded`,
          );
        }
        return accountLabel(account);
      },
    }),
  ];

  /** The sections are only needed here, so they are loaded when the export opens. */
  prepare(): void {
    this.taxData.ensureLoaded();
  }

  build(options: ExportOptions, scope: ExportScope): ExportDocument {
    const codes: readonly string[] | null = options.taxSections;
    return buildCategoryExport({
      rows: this.exportRows(codes),
      columns: this.columns,
      depth: options.depth,
      labels: {
        title: this.i18n.t('transactions.export.docTitleByCategory'),
        scope:
          codes === null
            ? scope
            : {
                ...scope,
                taxSections: this.i18n.t('transactions.export.scopeTaxSections', {
                  sections: codes.join(', '),
                }),
              },
        header: (column: DataTableVisibleColDef<CategoryReportRow, unknown>): string =>
          this.i18n.t(column.headerKey),
        total: this.i18n.t('transactions.export.total'),
      },
    });
  }

  /** The report limited to the categories of the chosen sections; all rows without a filter. */
  private exportRows(codes: readonly string[] | null): readonly CategoryReportRow[] {
    if (codes === null) return this.rows();
    const tags: ReadonlyMap<number, TaxTagCode> | null = this.taxTags.tags();
    const sections: readonly TaxSection[] | null = this.taxSectionList.sections();
    if (tags === null || sections === null) throw new Error('tax tags and sections are not loaded');
    const sectionsByCode = new Map<string, TaxSection>(
      sections.map((section: TaxSection): [string, TaxSection] => [section.code, section]),
    );
    return filterReportByTaxSections({
      rows: this.rows(),
      keep: (category: CategoryRow): boolean => {
        const code: string | undefined = effectiveTaxSection({
          category,
          byId: this.finance.categoriesById(),
          tags,
          sections: sectionsByCode,
        }).section?.code;
        return code !== undefined && codes.includes(code);
      },
    });
  }

  private textColumn(
    colId: 'booking_date' | 'purpose',
    headerKey: 'transactions.colDate' | 'transactions.colPurpose',
  ): DataTableColDef<CategoryReportRow> {
    return colDef<CategoryReportRow, string | null>({
      colId,
      headerKey,
      valueGetter: (row) => (row.kind === 'transaction' ? row.transaction[colId] : null),
    });
  }

  /** Leaves have their own value; a category's own value is 0 so an empty one sums up to 0 too. */
  private amountColumn(
    colId: string,
    headerKey:
      | 'transactions.byCategory.colAmount'
      | 'transactions.byCategory.colIncome'
      | 'transactions.byCategory.colExpenses',
    leafValue: (amount: number) => number | null,
  ): DataTableColDef<CategoryReportRow> {
    return colDef<CategoryReportRow, number | null>({
      colId,
      headerKey,
      align: 'end',
      aggFunc: 'sum',
      valueGetter: (row) => (row.kind === 'category' ? 0 : leafValue(row.transaction.amount)),
    });
  }
}
