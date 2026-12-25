import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TaxSection, TaxTagCode } from '@malva/shared/contracts/tax-tags';
import type { TableViewId } from '@malva/shared/contracts/user-settings';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { FinanceStore } from '../../../core/finance/finance.store';
import { TaxDataService } from '../../../core/services/tax-data.service';
import { TaxSectionsService } from '../../../core/services/tax-sections.service';
import { TaxTagsService } from '../../../core/services/tax-tags.service';
import { effectiveTaxSection } from '../../../core/tax/tax-sections';
import { TableDensityService } from '../../../core/services/table-density.service';
import { TranslationService } from '../../../core/services/translation.service';
import { tabDensityView } from '../transactions-tabs';
import { accountLabel } from '../../../core/utils/account-label';
import { toCssColor } from '../../../core/utils/category-color';
import { DataTableCellDirective } from '../../../shared/components/data-table/data-table-cell.directive';
import { DataTableComponent } from '../../../shared/components/data-table/data-table.component';
import {
  colDef,
  showDetailsOf,
  type DataTableColDef,
  type DataTableMenuItem,
  type DataTableOptions,
  type DataTableVisibleColDef,
} from '../../../shared/components/data-table/data-table.model';
import { AmountCellComponent } from '../cells/amount-cell/amount-cell.component';
import { TransactionsSelectionBarComponent } from '../selection-bar/transactions-selection-bar.component';
import { CategoryDialogs } from '../../categories/category-dialogs';
import { TransactionDialogs } from '../transaction-dialogs';
import { TransactionsStore } from '../transactions.store';
import { buildCategoryExport, maxCategoryDepth } from '../export/category-export';
import type { ExportDocument, ExportOptions, ExportScope } from '../export/export.model';
import { TransactionsExport } from '../export/transactions-export';
import {
  buildCategoryReport,
  compareReportRows,
  filterReportByTaxSections,
  type CategoryReportRow,
} from './category-report';

/**
 * "Umsätze nach Kategorien": the category tree with sums per category (over its subcategories)
 * and the transactions as leaves, over the shell's filtered transactions. Rows can be ticked to assign them a category in one go.
 */
@Component({
  selector: 'app-transactions-by-category',
  templateUrl: './transactions-by-category.component.html',
  styleUrl: './transactions-by-category.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DataTableComponent,
    DataTableCellDirective,
    AmountCellComponent,
    TransactionsSelectionBarComponent,
  ],
})
export class TransactionsByCategoryComponent {
  protected readonly store = inject(TransactionsStore);
  protected readonly finance = inject(FinanceStore);
  protected readonly i18n = inject(TranslationService);
  protected readonly densities: TableDensityService = inject(TableDensityService);
  protected readonly densityView: TableViewId = tabDensityView('categories');
  private readonly dialogs = inject(TransactionDialogs);
  private readonly categoryDialogs = inject(CategoryDialogs);
  private readonly exporter = inject(TransactionsExport);
  private readonly taxTags = inject(TaxTagsService);
  private readonly taxSections = inject(TaxSectionsService);
  private readonly taxData: TaxDataService = inject(TaxDataService);

  /** What the export can be limited to; `null` until the tags and the sections are loaded. */
  private readonly exportTaxSections = computed<readonly TaxSection[] | null>(() =>
    this.taxTags.tags() === null ? null : this.taxSections.sections(),
  );

  /** The ticked transaction leaves (ids); the table prunes it to the rows that pass the filters. */
  protected readonly selectedRowIds = signal<ReadonlySet<string | number>>(new Set());

  protected readonly rows = computed<CategoryReportRow[]>(() =>
    buildCategoryReport({
      transactions: this.store.filteredTransactions(),
      assignment: this.finance.categoryAssignment().byTransactionId,
      categories: this.finance.categories(),
    }),
  );

  protected readonly selectedRows = computed<readonly TransactionRow[]>(() => {
    const ids: ReadonlySet<string | number> = this.selectedRowIds();
    if (ids.size === 0) return [];
    return this.rows().flatMap((row: CategoryReportRow): TransactionRow[] =>
      row.kind === 'transaction' && ids.has(row.id) ? [row.transaction] : [],
    );
  });

  protected readonly invalidPatternNames = computed<string>(() =>
    this.finance
      .categoryAssignment()
      .invalidPatterns.map((category: CategoryRow) => category.name)
      .join(', '),
  );

  // Lambdas read signals when the table calls them, so the array is built once.
  protected readonly columns: readonly DataTableColDef<CategoryReportRow>[] = [
    colDef<CategoryReportRow, string | null>({
      colId: 'name',
      headerKey: 'transactions.byCategory.colName',
      filter: false,
      cellRenderer: 'categoryName',
      valueGetter: (row) => {
        if (row.kind === 'transaction') return row.transaction.counterparty_name;
        return row.category === null
          ? this.i18n.t('transactions.byCategory.unassigned')
          : row.category.name;
      },
    }),
    this.transactionText('booking_date', 'transactions.colDate'),
    this.amountColumn('amount', 'transactions.byCategory.colAmount', (amount) => amount),
    this.transactionText('purpose', 'transactions.colPurpose'),
    this.amountColumn('income', 'transactions.byCategory.colIncome', (amount) =>
      amount > 0 ? amount : null,
    ),
    this.amountColumn('expenses', 'transactions.byCategory.colExpenses', (amount) =>
      amount < 0 ? amount : null,
    ),
    colDef<CategoryReportRow, string | null>({
      colId: 'konto',
      headerKey: 'transactions.byCategory.colAccount',
      filter: false,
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
    colDef<CategoryReportRow, CategoryReportRow>({
      // Carries the tree order for `options.defaultSort`; the value is the row itself.
      colId: 'order',
      hide: true,
      filter: false,
      valueGetter: (row) => row,
      comparator: compareReportRows,
    }),
  ];

  protected readonly options: DataTableOptions<CategoryReportRow> = {
    treeData: { getParentId: (row) => row.parentId, groupColId: 'name', groupDefaultExpanded: 0 },
    getRowId: (row) => row.id,
    defaultSort: [{ colId: 'order', order: 1 }],
    autoSizeStrategy: { type: 'fitCellContents' },
    scrollHeight: 'flex',
    emptyKey: 'transactions.byCategory.empty',
    quickFilter: false,
    // Only transaction leaves can be ticked; category rows have no checkbox.
    rowSelection: {
      mode: 'multiple',
      isRowSelectable: (row: CategoryReportRow): boolean => row.kind === 'transaction',
    },
    // A transaction shows the list tab's details (its own columns) and can be edited or assigned;
    // a category node can be edited, the Unassigned node has no menu. In a multi-row selection the
    // transaction entries act on the selected transactions (see `TransactionDialogs.menuItems`).
    getContextMenuItems: ({ row, selectedRows }): readonly DataTableMenuItem[] => {
      if (row.kind === 'category') {
        const category: CategoryRow | null = row.category;
        if (category === null) return [];
        return [
          {
            nameKey: 'categories.menuEdit',
            action: (): void => this.categoryDialogs.openEdit(this.finance, category),
          },
        ];
      }
      const transaction: TransactionRow = row.transaction;
      return this.dialogs.menuItems({
        row: transaction,
        selectedRows: selectedRows.flatMap((selected: CategoryReportRow): TransactionRow[] =>
          selected.kind === 'transaction' ? [selected.transaction] : [],
        ),
        view: showDetailsOf<TransactionRow>(this.store.transactionColumns, transaction),
        onBulkAssigned: (): void => this.clearSelection(),
      });
    },
  };

  constructor() {
    // The export writes this report while the tab is shown, with the table's columns and sums.
    const unregister: () => void = this.exporter.register({
      view: this.densityView,
      maxDepth: computed<number>((): number => maxCategoryDepth(this.rows())),
      taxSections: this.exportTaxSections,
      taxSectionsError: this.taxData.error,
      build: (options: ExportOptions): ExportDocument =>
        buildCategoryExport({
          rows: this.exportRows(options.taxSections),
          columns: this.columns,
          depth: options.depth,
          labels: {
            title: this.i18n.t('transactions.export.docTitleByCategory'),
            scope: this.exportScope(options.taxSections),
            header: (column: DataTableVisibleColDef<CategoryReportRow, unknown>): string =>
              this.i18n.t(column.headerKey),
            total: this.i18n.t('transactions.export.total'),
          },
        }),
    });
    inject(DestroyRef).onDestroy(unregister);

    // The export dialog offers the sections once both are in, or says that loading them failed.
    this.taxData.ensureLoaded();
  }

  /** The report limited to the categories of the chosen sections; all rows without a filter. */
  private exportRows(codes: readonly string[] | null): readonly CategoryReportRow[] {
    if (codes === null) return this.rows();
    const tags: ReadonlyMap<number, TaxTagCode> | null = this.taxTags.tags();
    const sections: readonly TaxSection[] | null = this.taxSections.sections();
    if (tags === null || sections === null) throw new Error('tax tags and sections are not loaded');
    const sectionsByCode = new Map<string, TaxSection>(
      sections.map((section: TaxSection): [string, TaxSection] => [section.code, section]),
    );
    const byId = new Map<number, CategoryRow>(
      this.finance
        .categories()
        .map((category: CategoryRow): [number, CategoryRow] => [category.id, category]),
    );
    return filterReportByTaxSections({
      rows: this.rows(),
      keep: (category: CategoryRow): boolean => {
        const code: string | undefined = effectiveTaxSection({
          category,
          byId,
          tags,
          sections: sectionsByCode,
        }).section?.code;
        return code !== undefined && codes.includes(code);
      },
    });
  }

  private exportScope(codes: readonly string[] | null): ExportScope {
    const scope: ExportScope = this.exporter.scope();
    if (codes === null) return scope;
    return {
      ...scope,
      taxSections: this.i18n.t('transactions.export.scopeTaxSections', {
        sections: codes.join(', '),
      }),
    };
  }

  private transactionText(
    colId: 'booking_date' | 'purpose',
    headerKey: 'transactions.colDate' | 'transactions.colPurpose',
  ): DataTableColDef<CategoryReportRow> {
    return colDef<CategoryReportRow, string | null>({
      colId,
      headerKey,
      filter: false,
      valueGetter: (row) => (row.kind === 'transaction' ? row.transaction[colId] : null),
    });
  }

  /** Leaves show their own value; a category's own value is 0 so an empty node shows 0 too. */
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
      filter: false,
      cellRenderer: 'amount',
      align: 'end',
      aggFunc: 'sum',
      valueGetter: (row) => (row.kind === 'category' ? 0 : leafValue(row.transaction.amount)),
    });
  }

  /** A category's own colour as CSS (only category nodes are coloured); `null` for transactions,
   *  the unassigned node and categories without a colour. */
  protected swatchColor(row: CategoryReportRow): string | null {
    if (row.kind === 'transaction' || row.category === null) return null;
    return toCssColor(row.category);
  }

  protected assignSelected(): void {
    this.dialogs.openAssign(this.selectedRows(), (): void => this.clearSelection());
  }

  protected clearSelection(): void {
    this.selectedRowIds.set(new Set());
  }

  // See `TransactionsListComponent.asAmount`: the "amount" renderer is only wired to number columns.
  protected asAmount(value: unknown): number | null {
    if (value === null || typeof value === 'number') return value;
    throw new Error(`amount cell expects number | null, got ${typeof value}`);
  }
}
