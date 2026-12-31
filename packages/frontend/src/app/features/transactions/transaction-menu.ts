import { Injectable, inject } from '@angular/core';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { MeService } from '../../core/services/me.service';
import type { DataTableMenuItem } from '../../shared/components/data-table/data-table.model';
import { CategoryDialogs } from '../categories/category-dialogs';
import { categoryDraftFrom } from '../categories/category-draft';
import { TransactionEditor } from '../panels/transaction-panel/transaction-editor';

export interface TransactionMenuParams {
  readonly row: TransactionRow;
  /** The ticked transactions; the bulk menu applies when they hold `row` and another one. */
  readonly selectedRows: readonly TransactionRow[];
}

/** The row menu of the transactions table. Provided by the view. */
@Injectable()
export class TransactionMenu {
  private readonly categoryDialogs = inject(CategoryDialogs);
  private readonly editor = inject(TransactionEditor);
  private readonly me = inject(MeService);

  /**
   * View, Edit, Assign and Create category. On a row that is part of several ticked ones only Assign
   * is offered, for all of them. Edit and Assign continue in the transaction panel; for a row that is
   * not ticked they drop the ticks, because the panel shows either one transaction or the ticked ones.
   * A viewer gets View only.
   */
  items({ row, selectedRows }: TransactionMenuParams): readonly DataTableMenuItem[] {
    if (!this.me.canEdit()) return ['showDetails'];
    const bulk: boolean =
      selectedRows.length > 1 &&
      selectedRows.some((selected: TransactionRow): boolean => selected.id === row.id);
    return [
      bulk
        ? { nameKey: 'table.menuView', action: (): void => undefined, disabled: true }
        : 'showDetails',
      {
        nameKey: 'transactions.menuEdit',
        disabled: bulk,
        action: (): void => void this.editor.open(row.id, 'comment'),
      },
      {
        nameKey: 'transactions.menuAssign',
        tooltipKey: bulk ? 'transactions.menuAssignBulkTooltip' : 'transactions.menuAssignTooltip',
        action: (): void =>
          bulk ? this.editor.openTicked() : void this.editor.open(row.id, 'category'),
      },
      {
        nameKey: 'transactions.menuCreateCategory',
        tooltipKey: 'transactions.menuCreateCategoryTooltip',
        disabled: bulk,
        action: (): void => {
          this.categoryDialogs.openCreate(categoryDraftFrom(row));
        },
      },
    ];
  }
}
