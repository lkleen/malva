import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  untracked,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { debounceTime } from 'rxjs';
import { FinanceStore } from '../../../core/finance/finance.store';
import { TranslationService } from '../../../core/services/translation.service';
import { accountLabel } from '../../../core/utils/account-label';
import { DataTableCellDirective } from '../../../shared/components/data-table/data-table-cell.directive';
import { DataTableComponent } from '../../../shared/components/data-table/data-table.component';
import {
  colDef,
  type DataTableColDef,
  type DataTableOptions,
} from '../../../shared/components/data-table/data-table.model';
import { AmountCellComponent } from '../../transactions/cells/amount-cell/amount-cell.component';
import type { CategoryFormState } from '../category-form/category-form-state';
import { matchesOf, type Preview, type PreviewRow } from './category-matches';

const DEBOUNCE_MS = 300;
const NO_ROWS: readonly PreviewRow[] = [];

/** A form together with its input, so that a late input is never taken for another category's. */
interface FormInput {
  readonly state: CategoryFormState;
  readonly row: CategoryRow;
}

function inputOf(state: CategoryFormState): FormInput {
  return { state, row: state.toRow(state.draft()) };
}

/**
 * The transactions the pattern in a category form matches, and what becomes of them: assigned here,
 * stored elsewhere, or claimed by a category that comes first. Follows the input after 300 ms.
 */
@Component({
  selector: 'app-category-matches',
  templateUrl: './category-matches.component.html',
  styleUrl: './category-matches.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AmountCellComponent, DataTableCellDirective, DataTableComponent],
})
export class CategoryMatchesComponent {
  protected readonly i18n = inject(TranslationService);
  private readonly finance = inject(FinanceStore);

  readonly state = input.required<CategoryFormState>();

  private readonly settledInput = toSignal(
    toObservable(computed<FormInput>(() => inputOf(this.state()))).pipe(debounceTime(DEBOUNCE_MS)),
  );
  private readonly shown = computed<FormInput>(() => {
    const state: CategoryFormState = this.state();
    const settled: FormInput | undefined = this.settledInput();
    return settled?.state === state ? settled : untracked((): FormInput => inputOf(state));
  });

  private readonly preview = computed<Preview>(() => matchesOf(this.shown().row, this.finance));

  protected readonly rows = computed<readonly PreviewRow[]>(() => {
    const preview: Preview = this.preview();
    return preview.kind === 'ready' ? preview.rows : NO_ROWS;
  });

  protected readonly summary = computed<string>(() => {
    const rows: readonly PreviewRow[] = this.rows();
    const assigned: number = rows.filter(
      (row: PreviewRow) => row.status === 'assignedHere' || row.status === 'storedHere',
    ).length;
    return this.i18n.t('categories.edit.summary', { matching: rows.length, assigned });
  });

  protected readonly columns: readonly DataTableColDef<PreviewRow>[] = [
    colDef<PreviewRow, string>({
      colId: 'status',
      headerKey: 'categories.edit.colStatus',
      cellRenderer: 'status',
      valueGetter: (row: PreviewRow) => this.statusLabel(row),
    }),
    colDef<PreviewRow, string>({
      colId: 'value_date',
      headerKey: 'transactions.colValuta',
      filter: 'date',
      valueGetter: (row: PreviewRow) => row.transaction.value_date,
    }),
    colDef<PreviewRow, number>({
      colId: 'amount',
      headerKey: 'transactions.colAmount',
      cellRenderer: 'amount',
      align: 'end',
      filter: 'numeric',
      valueGetter: (row: PreviewRow) => row.transaction.amount,
    }),
    colDef<PreviewRow, string | null>({
      colId: 'counterparty_name',
      headerKey: 'transactions.colRecipient',
      valueGetter: (row: PreviewRow) => row.transaction.counterparty_name,
    }),
    colDef<PreviewRow, string | null>({
      colId: 'purpose',
      headerKey: 'transactions.colPurpose',
      valueGetter: (row: PreviewRow) => row.transaction.purpose,
    }),
    colDef<PreviewRow, string>({
      colId: 'account',
      headerKey: 'transactions.colAccountLabel',
      valueGetter: (row: PreviewRow) => this.accountLabelOf(row.transaction),
    }),
    colDef<PreviewRow, string | null>({
      colId: 'stored',
      headerKey: 'transactions.colCategory',
      valueGetter: (row: PreviewRow) =>
        row.transaction.category_id === null
          ? null
          : (this.finance.categoryPathsById().get(row.transaction.category_id) ?? null),
    }),
    {
      colId: 'id',
      hide: true,
      filter: false,
      valueGetter: (row: PreviewRow) => row.transaction.id,
    },
  ];

  protected readonly options: DataTableOptions<PreviewRow> = {
    getRowId: (row: PreviewRow) => row.transaction.id,
    defaultSort: [
      { colId: 'value_date', order: -1 },
      { colId: 'id', order: -1 },
    ],
    autoSizeStrategy: { type: 'fitCellContents' },
    scrollHeight: 'flex',
    emptyKey: 'categories.edit.previewEmpty',
  };

  protected statusLabel(row: PreviewRow): string {
    if (row.status === 'storedElsewhere') {
      return this.i18n.t('categories.edit.status.storedElsewhere', { path: row.otherPath ?? '' });
    }
    if (row.status === 'claimed') {
      return this.i18n.t('categories.edit.status.claimed', { path: row.otherPath ?? '' });
    }
    return this.i18n.t(`categories.edit.status.${row.status}`);
  }

  // `DataTableCellContext` hands values and rows as `unknown`/`Row`; the renderers are only wired
  // to the `amount` column (number) and the `status` column.
  protected asAmount(value: unknown): number | null {
    if (value === null || typeof value === 'number') return value;
    throw new Error(`amount cell expects number | null, got ${typeof value}`);
  }

  protected asText(value: unknown): string {
    if (typeof value === 'string') return value;
    throw new Error(`status cell expects a string, got ${typeof value}`);
  }

  private accountLabelOf(transaction: TransactionRow): string {
    const account: AccountRow | undefined = this.finance.accountsById().get(transaction.account_id);
    if (!account) throw new Error(`account ${transaction.account_id} is not loaded`);
    return accountLabel(account);
  }
}
