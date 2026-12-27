import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  untracked,
  viewChild,
} from '@angular/core';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { CategorySwatchComponent } from '../../../shared/components/category-swatch/category-swatch.component';
import { DataTableCellDirective } from '../../../shared/components/data-table/data-table-cell.directive';
import { DataTableComponent } from '../../../shared/components/data-table/data-table.component';
import type {
  DataTableMenuItem,
  DataTableOptions,
  DataTableVisibleColDef,
} from '../../../shared/components/data-table/data-table.model';
import { SelectionStore } from '../../../core/finance/selection.store';
import { FinanceStore } from '../../../core/finance/finance.store';
import { TableDensityService } from '../../../core/services/table-density.service';
import { TranslationService } from '../../../core/services/translation.service';
import { AmountCellComponent } from '../cells/amount-cell/amount-cell.component';
import { TransactionsSelectionBarComponent } from '../selection-bar/transactions-selection-bar.component';
import { TransactionEditor } from '../../panels/transaction-panel/transaction-editor';
import { TransactionMenu } from '../transaction-menu';
import { TransactionsStore } from '../transactions.store';
import type { ExportDocument, ExportOptions, ExportScope } from '../export/export.model';
import { buildListExport } from '../export/list-export';
import { TransactionsExport } from '../export/transactions-export';

/**
 * The transactions table, the main panel of its view. Sorting, column filters and paging are
 * `<app-data-table>`'s (a PrimeNG `p-table` underneath); the shared filter (accounts, period,
 * category, search) arrives as `externalFilter`. See the `transactions-table` skill.
 */
@Component({
  selector: 'app-transactions-list',
  templateUrl: './transactions-list.component.html',
  styleUrl: './transactions-list.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DataTableComponent,
    DataTableCellDirective,
    AmountCellComponent,
    CategorySwatchComponent,
    TransactionsSelectionBarComponent,
  ],
})
export class TransactionsListComponent {
  protected readonly store = inject(TransactionsStore);
  protected readonly finance = inject(FinanceStore);
  protected readonly i18n = inject(TranslationService);
  protected readonly densities: TableDensityService = inject(TableDensityService);
  protected readonly selection = inject(SelectionStore);
  protected readonly editor = inject(TransactionEditor);
  private readonly menu = inject(TransactionMenu);
  private readonly exporter = inject(TransactionsExport);
  private readonly table = viewChild.required(DataTableComponent<TransactionRow>);

  /** The store's options plus the active row, the checkboxes and the row menu. */
  protected readonly options: DataTableOptions<TransactionRow> = {
    ...this.store.listOptions,
    rowActivation: true,
    rowSelection: { mode: 'multiple' },
    getContextMenuItems: (params): readonly DataTableMenuItem[] => this.menu.items(params),
  };

  constructor() {
    // The export writes the table as shown: its visible columns, filters and sort, read
    // from the table only when a document is built.
    const unregister: () => void = this.exporter.register({
      view: 'transactions-list',
      maxDepth: null,
      taxSections: null,
      taxSectionsError: null,
      build: (_options: ExportOptions, scope: ExportScope): ExportDocument =>
        buildListExport({
          snapshot: this.table().exportSnapshot(),
          labels: {
            title: this.i18n.t('transactions.export.docTitleList'),
            scope,
            header: (column: DataTableVisibleColDef<TransactionRow, unknown>): string =>
              this.i18n.t(column.headerKey),
          },
        }),
    });
    inject(DestroyRef).onDestroy(unregister);

    // A saved edit mutates its row in place (see `FinanceStore.saveTransaction`), so the
    // table only needs a repaint, which keeps its page and filters. The first run is skipped:
    // nothing has been edited yet.
    let seenRevision: number = this.finance.revision();
    effect((): void => {
      const revision: number = this.finance.revision();
      untracked((): void => {
        if (revision === seenRevision) return;
        seenRevision = revision;
        this.table().refresh();
      });
    });
  }

  protected assignTicked(): void {
    const rows: readonly TransactionRow[] = this.selection.tickedTransactions();
    if (rows.length > 1) this.editor.openTicked();
    else void this.editor.open(rows[0].id, 'category');
  }

  // `DataTableCellContext.value` is `unknown` by design — a cell renderer can be shared by columns
  // with different `Value` types, so the data-table component has no honest concrete type to hand
  // back (see the `colDef()` doc comment in `data-table.model.ts` for the same erasure). Narrowing
  // here, once, keeps the "amount" template's binding to `<app-transaction-amount-cell>` typed
  // without a template-level `$any()` cast. Fails loudly rather than defensively: the "amount"
  // renderer is only ever wired to `amount`/`balance`, both `number | null`, so anything else here
  // means a column was mis-wired to this renderer, not a value worth silently coercing to `null`.
  protected asAmount(value: unknown): number | null {
    if (value === null || typeof value === 'number') return value;
    throw new Error(`amount cell expects number | null, got ${typeof value}`);
  }
}
