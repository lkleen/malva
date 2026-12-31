import { formatNumber } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import { FinanceStore } from '../../../core/finance/finance.store';
import { SelectionStore } from '../../../core/finance/selection.store';
import { LocaleService } from '../../../core/services/locale.service';
import { MeService } from '../../../core/services/me.service';
import { TableDensityService } from '../../../core/services/table-density.service';
import { TranslationService } from '../../../core/services/translation.service';
import { TaxCodeComponent } from '../../../core/tax/tax-code/tax-code.component';
import type { EffectiveTaxSection } from '../../../core/tax/tax-sections';
import { accountLabel } from '../../../core/utils/account-label';
import { CategorySwatchComponent } from '../../../shared/components/category-swatch/category-swatch.component';
import { DataTableCellDirective } from '../../../shared/components/data-table/data-table-cell.directive';
import { DataTableToolbarOutlet } from '../../../shared/components/data-table/data-table-toolbar-outlet';
import { DataTableComponent } from '../../../shared/components/data-table/data-table.component';
import {
  colDef,
  type DataTableColDef,
  type DataTableMenuItem,
  type DataTableOptions,
} from '../../../shared/components/data-table/data-table.model';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { AmountCellComponent } from '../../transactions/cells/amount-cell/amount-cell.component';
import { CategoriesStore } from '../categories.store';
import { CategoryEditor } from '../category-panel/category-editor';
import { ColorCellComponent } from '../cells/color-cell/color-cell.component';

/**
 * The categories view's main panel: the category tree (`categories`) with `<app-data-table>`. Every
 * column but the count and the sum of the period is the stored value; `kind` and the booleans are
 * translated.
 */
@Component({
  selector: 'app-categories-table',
  templateUrl: './categories-table.component.html',
  styleUrl: './categories-table.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: DataTableToolbarOutlet,
      useFactory: (): DataTableToolbarOutlet => inject(CategoriesStore).toolbar,
    },
  ],
  imports: [
    AmountCellComponent,
    CategorySwatchComponent,
    ColorCellComponent,
    DataTableCellDirective,
    DataTableComponent,
    TaxCodeComponent,
    TraceIdComponent,
  ],
})
export class CategoriesTableComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly store = inject(CategoriesStore);
  protected readonly finance = inject(FinanceStore);
  protected readonly selection = inject(SelectionStore);
  protected readonly editor = inject(CategoryEditor);
  private readonly locale = inject(LocaleService).locale;
  protected readonly densities = inject(TableDensityService);
  private readonly me = inject(MeService);

  // Lookups and translations are lambdas evaluated live (they read signals when the table calls
  // them), so the array itself is built once.
  protected readonly columns: readonly DataTableColDef<CategoryRow>[] = [
    { colId: 'name', headerKey: 'categories.colName', cellRenderer: 'name' },
    // Of the period, with the subcategories; a tree has text filters only, so these have none.
    colDef<CategoryRow, number | null>({
      colId: 'count',
      headerKey: 'categories.colCount',
      align: 'end',
      filter: false,
      valueGetter: (row) => this.store.sumsById().get(row.id)?.count ?? null,
      valueFormatter: (value) =>
        value === null ? '—' : formatNumber(value, this.locale(), '1.0-0'),
    }),
    colDef<CategoryRow, number | null>({
      colId: 'sum',
      headerKey: 'categories.colSum',
      align: 'end',
      filter: false,
      cellRenderer: 'amount',
      valueGetter: (row) => this.store.sumsById().get(row.id)?.sum ?? null,
    }),
    colDef<CategoryRow, string | null>({
      colId: 'taxSection',
      headerKey: 'categories.colTaxSection',
      valueGetter: (row) => this.taxSectionLabel(row),
      cellRenderer: 'taxSection',
    }),
    { colId: 'number', headerKey: 'categories.colNumber' },
    colDef<CategoryRow, string>({
      colId: 'kind',
      headerKey: 'categories.colType',
      valueGetter: (row) => this.typeLabel(row.kind),
      valueFormatter: (value) => value,
      filterValueGetter: (row) => this.typeLabel(row.kind),
      getQuickFilterText: (value) => value,
    }),
    { colId: 'pattern', headerKey: 'categories.colPattern' },
    colDef<CategoryRow, string>({
      colId: 'is_regex',
      headerKey: 'categories.colIsRegex',
      valueGetter: (row) => this.yesNo(row.is_regex),
      valueFormatter: (value) => value,
      filterValueGetter: (row) => this.yesNo(row.is_regex),
      getQuickFilterText: (value) => value,
    }),
    colDef<CategoryRow, string | null>({
      colId: 'color',
      headerKey: 'categories.colColor',
      valueGetter: (row) => row.color,
      cellRenderer: 'color',
      filter: false,
    }),
    { colId: 'comment', headerKey: 'categories.colComment' },
    colDef<CategoryRow, string>({
      colId: 'skip_in_reports',
      headerKey: 'categories.colSkipInReports',
      valueGetter: (row) => this.yesNo(row.skip_in_reports),
      valueFormatter: (value) => value,
      filterValueGetter: (row) => this.yesNo(row.skip_in_reports),
      getQuickFilterText: (value) => value,
    }),
    colDef<CategoryRow, string | null>({
      colId: 'konto',
      headerKey: 'categories.colAccount',
      valueGetter: (row) => this.rowAccountLabel(row),
    }),
    { colId: 'account_category', headerKey: 'categories.colAccountCategory' },
    {
      // The column exists only to carry the id tie-break for `options.defaultSort` below.
      colId: 'id',
      hide: true,
      filter: false,
    },
  ];

  protected readonly options: DataTableOptions<CategoryRow> = {
    treeData: { getParentId: (row) => row.parent_id, groupColId: 'name' },
    getRowId: (row) => row.id,
    defaultSort: [
      { colId: 'name', order: 1 },
      { colId: 'id', order: 1 },
    ],
    autoSizeStrategy: { type: 'fitCellContents' },
    scrollHeight: 'flex',
    emptyKey: 'categories.empty',
    rowActivation: true,
    // Edit (View for a viewer) only: the page has no transaction to prefill a new category from.
    getContextMenuItems: ({ row }): readonly DataTableMenuItem[] => [
      {
        nameKey: this.me.canEdit() ? 'categories.menuEdit' : 'table.menuView',
        action: (): void => void this.editor.open(row.id),
      },
    ],
  };

  /** The effective tax section of `row` for the cell template; `null` while the tags load. */
  protected taxOf(row: CategoryRow): EffectiveTaxSection | null {
    const byId: ReadonlyMap<number, EffectiveTaxSection> | null = this.store.taxByCategoryId();
    if (byId === null) return null;
    const tax: EffectiveTaxSection | undefined = byId.get(row.id);
    if (!tax) throw new Error(`category ${row.id} has no tax section entry`);
    return tax;
  }

  protected sectionName(tax: EffectiveTaxSection): string {
    if (!tax.section) throw new Error('no section to name');
    return tax.section.name;
  }

  protected asAmount(value: unknown): number | null {
    if (value === null || typeof value === 'number') return value;
    throw new Error(`amount cell expects number | null, got ${typeof value}`);
  }

  // `DataTableCellContext.value` is `unknown`; the "color" renderer is only wired to the `color`
  // column, whose value is `string | null`. Anything else means a mis-wired column.
  protected asCssColor(value: unknown): string | null {
    if (value === null || typeof value === 'string') return value;
    throw new Error(`color cell expects string | null, got ${typeof value}`);
  }

  /**
   * The text the table sorts and filters the tax column by: the section code and name, "Not
   * tax-relevant" for St-0, null (a dash) when nothing is tagged on the chain.
   */
  private taxSectionLabel(row: CategoryRow): string | null {
    const tax: EffectiveTaxSection | null = this.taxOf(row);
    if (tax === null) return null;
    if (tax.section) return `${tax.section.code} ${this.sectionName(tax)}`;
    return tax.sourceCategoryId === null ? null : this.i18n.t('tax.section.excluded');
  }

  /** Kind: 'expense', 'income', or null = any. */
  private typeLabel(value: 'expense' | 'income' | null): string {
    if (value === null) return this.i18n.t('categories.type.any');
    if (value === 'expense') return this.i18n.t('categories.type.expense');
    if (value === 'income') return this.i18n.t('categories.type.income');
    return String(value);
  }

  private yesNo(value: boolean): string {
    return this.i18n.t(value ? 'booleans.yes' : 'booleans.no');
  }

  private rowAccountLabel(row: CategoryRow): string | null {
    if (row.account_id === null) return null;
    const account: AccountRow | undefined = this.finance.accountsById().get(row.account_id);
    if (!account) throw new Error(`category ${row.id}: account ${row.account_id} is not loaded`);
    return accountLabel(account);
  }
}
