import { DestroyRef, Injectable, computed, inject } from '@angular/core';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { withSubcategories } from '../../core/finance/category-sums';
import { FilterStore } from '../../core/finance/filter.store';
import { FinanceStore } from '../../core/finance/finance.store';
import { SelectionStore } from '../../core/finance/selection.store';
import { ShownTransactions } from '../../core/finance/shown-transactions';
import { TranslationService } from '../../core/services/translation.service';
import { DateRange, isInRange } from '../../core/utils/date-range';
import { quickFilterMatches } from '../../shared/components/data-table/data-table.defaults';
import {
  colDef,
  type DataTableColDef,
  type DataTableOptions,
} from '../../shared/components/data-table/data-table.model';
import { accountsSummary } from './accounts-summary';

/**
 * What the table, the export and the toolbar of the transactions view share: the columns and the
 * rows that pass the {@link FilterStore}. The rows themselves are the {@link FinanceStore}'s.
 * Provided by the view, so opening it refreshes the data.
 */
@Injectable()
export class TransactionsStore {
  private readonly finance = inject(FinanceStore);
  private readonly filter = inject(FilterStore);
  private readonly i18n = inject(TranslationService);

  // Every lookup below is a `valueGetter` calling straight into the live `accountsById()`
  // signal rather than a snapshot captured once — the row stays raw (skill
  // §2/§3), and the table only ever sees the id-resolved *name*, never the id itself. Reading a
  // signal from inside a `valueGetter` closure that runs during `<app-data-table>`'s own change
  // detection still registers as one of *that* render's dependencies, so a late-arriving
  // account list repaints the table once it loads. This array itself reads no signal —
  // only the closures do, lazily, when the table calls them — so it's a plain field, built once,
  // not a `computed` that would never re-run.
  readonly transactionColumns: readonly DataTableColDef<TransactionRow>[] = [
    { colId: 'value_date', headerKey: 'transactions.colValuta', filter: 'date' },
    {
      colId: 'amount',
      headerKey: 'transactions.colAmount',
      cellRenderer: 'amount',
      align: 'end',
      filter: 'numeric',
    },
    {
      colId: 'balance',
      headerKey: 'transactions.colBalance',
      cellRenderer: 'amount',
      align: 'end',
      filter: 'numeric',
    },
    { colId: 'purpose', headerKey: 'transactions.colPurpose' },
    { colId: 'booking_date', headerKey: 'transactions.colDate', filter: 'date' },
    colDef<TransactionRow, string | null>({
      colId: 'konto_holder_name',
      headerKey: 'transactions.colAccountHolder',
      valueGetter: (row) => this.finance.accountsById().get(row.account_id)?.holder_name ?? null,
    }),
    colDef<TransactionRow, string | null>({
      colId: 'konto_bic',
      headerKey: 'transactions.colAccountBic',
      valueGetter: (row) => this.finance.accountsById().get(row.account_id)?.bic ?? null,
    }),
    colDef<TransactionRow, string | null>({
      colId: 'konto_account_number',
      headerKey: 'transactions.colAccountNumber',
      valueGetter: (row) => this.finance.accountsById().get(row.account_id)?.account_number ?? null,
    }),
    colDef<TransactionRow, string | null>({
      colId: 'konto_label',
      headerKey: 'transactions.colAccountLabel',
      valueGetter: (row) => this.finance.accountsById().get(row.account_id)?.label ?? null,
    }),
    { colId: 'counterparty_name', headerKey: 'transactions.colRecipient' },
    { colId: 'counterparty_account', headerKey: 'transactions.colRecipientAccount' },
    { colId: 'counterparty_bank_code', headerKey: 'transactions.colRecipientBank' },
    { colId: 'booking_text', headerKey: 'transactions.colBookingType' },
    { colId: 'transaction_code', headerKey: 'transactions.colTransactionCode' },
    { colId: 'end_to_end_id', headerKey: 'transactions.colEndToEndId' },
    // The *stored* category only, resolved like `account_id` above — not the pattern-matched one
    // the by-category tab groups by (skill §2.5).
    colDef<TransactionRow, string | null>({
      colId: 'category_path',
      headerKey: 'transactions.colCategory',
      cellRenderer: 'category',
      valueGetter: (row) =>
        row.category_id === null
          ? null
          : (this.finance.categoryPathsById().get(row.category_id) ?? null),
    }),
    { colId: 'comment', headerKey: 'transactions.colComment' },
    colDef<TransactionRow, string>({
      colId: 'pending',
      headerKey: 'transactions.colPending',
      valueGetter: (row) => (row.pending ? 'yes' : 'no'),
      valueFormatter: (value) => this.i18n.t(value === 'yes' ? 'booleans.yes' : 'booleans.no'),
    }),
    {
      // The column exists only to carry the id tie-break for `listOptions.defaultSort` below.
      colId: 'id',
      hide: true,
      filter: false,
    },
  ];

  // Earliest value date first, ties broken by the oldest id.
  // The shell owns the search field, so the table's own is off. The row menu lives in
  // `TransactionsListComponent` (its Edit entry opens a dialog, which the store must not know).
  readonly listOptions: DataTableOptions<TransactionRow> = {
    getRowId: (row) => row.id,
    defaultSort: [
      { colId: 'value_date', order: 1 },
      { colId: 'id', order: 1 },
    ],
    autoSizeStrategy: { type: 'fitCellContents' },
    minWidth: '82rem',
    scrollHeight: 'flex',
    emptyKey: 'transactions.empty',
    quickFilter: false,
  };

  /**
   * By the category a transaction is assigned to, stored or matched by pattern. Reads the assignment
   * only while a category is chosen: only then must an edit yield a new filter, which takes the table
   * back to its first page.
   */
  private readonly categoryFilter = computed<((row: TransactionRow) => boolean) | null>(() => {
    const chosen: number | 'none' | null = this.filter.category();
    if (chosen === null) return null;
    const assignment: ReadonlyMap<number, CategoryRow | null> =
      this.finance.categoryAssignment().byTransactionId;
    if (chosen === 'none') return (row: TransactionRow): boolean => assignment.get(row.id) === null;
    const ids: ReadonlySet<number> = withSubcategories(chosen, this.finance.categories());
    return (row: TransactionRow): boolean => {
      const category: CategoryRow | null | undefined = assignment.get(row.id);
      return category !== null && category !== undefined && ids.has(category.id);
    };
  });

  /**
   * The filter of the view: account not excluded, booking date within the range, category and search
   * matching. `null` when none of them restricts anything, so the table skips the pass entirely.
   */
  readonly rowFilter = computed<((row: TransactionRow) => boolean) | null>(() => {
    const range: DateRange | null = this.filter.range();
    const excluded: ReadonlySet<number> = this.filter.excludedAccountIds();
    const search: string = this.filter.search();
    const inCategory: ((row: TransactionRow) => boolean) | null = this.categoryFilter();
    if (range === null && excluded.size === 0 && inCategory === null && search.trim() === '') {
      return null;
    }
    return (row: TransactionRow): boolean =>
      !excluded.has(row.account_id) &&
      (range === null || isInRange(row.booking_date, range)) &&
      (inCategory === null || inCategory(row)) &&
      quickFilterMatches(row, this.transactionColumns, search);
  });

  /**
   * The account selection as one line ("All accounts", "2 of 3 accounts", …) for the
   * toolbar and the export's scope.
   */
  readonly accountsText = computed<string>((): string =>
    accountsSummary({
      accounts: this.finance.accounts(),
      excludedIds: this.filter.excludedAccountIds(),
      i18n: this.i18n,
    }),
  );

  /** The chosen category's path, "Unassigned", or `null` without a category filter. */
  readonly categoryText = computed<string | null>((): string | null => {
    const chosen: number | 'none' | null = this.filter.category();
    if (chosen === null) return null;
    if (chosen === 'none') return this.i18n.t('categoriesPanel.unassigned');
    return this.finance.categoryPathsById().get(chosen) ?? String(chosen);
  });

  readonly filteredTransactions = computed<readonly TransactionRow[]>(() => {
    this.finance.revision(); // Recompute after an in-place edit (see `FinanceStore.saveTransaction`).
    const filter: ((row: TransactionRow) => boolean) | null = this.rowFilter();
    const transactions: readonly TransactionRow[] = this.finance.transactions();
    return filter ? transactions.filter(filter) : transactions;
  });

  constructor() {
    this.finance.refresh();
    const destroyRef: DestroyRef = inject(DestroyRef);
    destroyRef.onDestroy(inject(ShownTransactions).use(this.filteredTransactions));
    // A bulk command must not reach rows the user no longer sees.
    const selection: SelectionStore = inject(SelectionStore);
    destroyRef.onDestroy((): void => selection.clearTicks());
  }
}
