import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type {
  TransactionEditableFields,
  TransactionRow,
} from '@malva/shared/contracts/transactions';
import { FinanceStore } from '../../../core/finance/finance.store';
import { SelectionStore } from '../../../core/finance/selection.store';
import { LocaleService } from '../../../core/services/locale.service';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import { accountLabel } from '../../../core/utils/account-label';
import { assignCategories } from '../../../core/utils/category-matching';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { CategoryFieldComponent } from '../../transactions/category-field/category-field.component';
import { type EditorField, TransactionEditor } from './transaction-editor';

/**
 * Edits the active transaction, or assigns a category to all ticked ones. A viewer only sees the
 * values.
 */
@Component({
  selector: 'app-transaction-panel',
  templateUrl: './transaction-panel.component.html',
  styleUrl: './transaction-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CategoryFieldComponent, DecimalPipe, TraceIdComponent],
})
export class TransactionPanelComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  protected readonly editor = inject(TransactionEditor);
  protected readonly selection = inject(SelectionStore);
  protected readonly canEdit = inject(MeService).canEdit;
  private readonly finance = inject(FinanceStore);

  private readonly comment = viewChild<ElementRef<HTMLTextAreaElement>>('comment');
  private readonly category = viewChild(CategoryFieldComponent);

  protected readonly account = computed<string>(() => {
    const row: TransactionRow | null = this.editor.row();
    const account: AccountRow | undefined =
      row === null ? undefined : this.finance.accountsById().get(row.account_id);
    return account === undefined ? '' : accountLabel(account);
  });

  /**
   * The category the matching rule gives the transaction while none is chosen for it: with the form's
   * values, because the comment is searched too and a chosen category may just have been taken off.
   */
  protected readonly automaticCategory = computed<CategoryRow | null>(() => {
    const row: TransactionRow | null = this.editor.row();
    const values: TransactionEditableFields | null = this.editor.values();
    if (row === null || values === null || values.category_id !== null) return null;
    const { byTransactionId } = assignCategories({
      transactions: [{ ...row, ...values }],
      categories: this.finance.categories(),
      accountsById: this.finance.accountsById(),
    });
    return byTransactionId.get(row.id) ?? null;
  });

  /** The single transaction's category as text, for who cannot change it. */
  protected readonly categoryText = computed<string>(() => {
    const chosen: number | null = this.editor.values()?.category_id ?? null;
    const id: number | null = chosen ?? this.automaticCategory()?.id ?? null;
    if (id === null) return this.i18n.t('transactions.edit.noCategory');
    const category: string = this.finance.categoryPathsById().get(id) ?? String(id);
    return chosen === null
      ? this.i18n.t('transactionPanel.automaticValue', { category })
      : category;
  });

  protected readonly canSave = computed<boolean>(
    () =>
      this.editor.dirty() && !this.editor.saving() && this.editor.failure()?.kind !== 'conflict',
  );

  protected readonly tickedSum = computed<number>(() =>
    this.editor.rows().reduce((sum: number, row: TransactionRow) => sum + row.amount, 0),
  );

  /** The category the ticked transactions share, chosen or matched, or that they differ. */
  protected readonly tickedCategory = computed<string>(() => {
    const assignment: ReadonlyMap<number, CategoryRow | null> =
      this.finance.categoryAssignment().byTransactionId;
    const rows: readonly TransactionRow[] = this.editor.rows();
    const ids = new Set<number | null>(
      rows.map(
        (row: TransactionRow): number | null => assignment.get(row.id)?.id ?? row.category_id,
      ),
    );
    if (ids.size !== 1) return this.i18n.t('transactions.assign.mixed');
    const [id] = ids;
    if (id === null) return this.i18n.t('transactions.edit.noCategory');
    const category: string = this.finance.categoryPathsById().get(id) ?? String(id);
    return rows.every((row: TransactionRow): boolean => row.category_id === null)
      ? this.i18n.t('transactionPanel.automaticValue', { category })
      : category;
  });

  protected readonly canAssign = computed<boolean>(
    () =>
      this.editor.bulkCategory() !== undefined &&
      !this.editor.bulkSaving() &&
      this.editor.bulkFailure()?.kind !== 'conflict',
  );

  constructor() {
    effect((): void => {
      const field: EditorField | null = this.editor.focusRequest();
      const comment: HTMLTextAreaElement | undefined = this.comment()?.nativeElement;
      const category: CategoryFieldComponent | undefined = this.category();
      if (field === null || (field === 'comment' ? comment : category) === undefined) return;
      this.editor.focusRequest.set(null);
      // After the menu the command came from has given the focus back.
      setTimeout((): void => (field === 'comment' ? comment?.focus() : category?.focus()));
    });
  }

  protected onCommentInput(event: Event): void {
    const target: EventTarget | null = event.target;
    if (!(target instanceof HTMLTextAreaElement)) throw new Error('expected a textarea event');
    this.editor.edit({ comment: target.value });
  }

  protected name(row: TransactionRow): string {
    return row.counterparty_name ?? row.purpose ?? this.i18n.t('transactionPanel.unnamed');
  }
}
