import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type {
  TransactionEditableFields,
  TransactionRow,
} from '@malva/shared/contracts/transactions';
import { firstValueFrom, type Observable } from 'rxjs';
import { DraftGuard } from '../../../core/drafts/draft-guard';
import { FinanceStore } from '../../../core/finance/finance.store';
import { SelectionStore } from '../../../core/finance/selection.store';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import { traceIdOf } from '../../../core/utils/trace-id';
import { DockingController } from '../../../shared/docking/docking.controller';
import { conflictCountOf, toSaveError, type SaveFailure } from './save-failure';

/** The panel's id in the layout of every view that offers it. */
export const TRANSACTION_PANEL_ID = 'details';

interface TransactionDraft {
  readonly id: number;
  /** The stored values the edit started from. */
  readonly base: TransactionEditableFields;
  readonly next: TransactionEditableFields;
}

/** Which field a command wants the user to continue in. */
export type EditorField = 'comment' | 'category';

/** A failed bulk save, with the number of rows that were changed elsewhere, if known. */
export interface BulkFailure extends SaveFailure {
  readonly conflicts: number | null;
}

/** An empty comment is stored as NULL, like a comment that was never set. */
function normalizeComment(comment: string | null): string | null {
  return comment === null || comment === '' ? null : comment;
}

function editableOf(row: TransactionRow): TransactionEditableFields {
  return { comment: normalizeComment(row.comment), category_id: row.category_id };
}

function sameFields(a: TransactionEditableFields, b: TransactionEditableFields): boolean {
  return a.comment === b.comment && a.category_id === b.category_id;
}

/**
 * What the transaction panel edits: the active transaction's comment and category, or the category
 * of all ticked ones when there are several. Provided by the view, so the input survives moving,
 * hiding and closing the panel.
 */
@Injectable()
export class TransactionEditor {
  private readonly finance = inject(FinanceStore);
  private readonly selection = inject(SelectionStore);
  private readonly guard = inject(DraftGuard);
  private readonly docking = inject(DockingController);
  private readonly i18n = inject(TranslationService);
  private readonly me = inject(MeService);

  private readonly draft = signal<TransactionDraft | null>(null);
  private running: Promise<boolean> | null = null;

  /** The transaction being edited; `null` when none is active or it is gone after a reload. */
  readonly row = this.selection.transaction;
  /** The ticked transactions, when there are several: then they are edited instead. */
  readonly rows = computed<readonly TransactionRow[]>(() => {
    const ticked: readonly TransactionRow[] = this.selection.tickedTransactions();
    return ticked.length > 1 ? ticked : [];
  });

  /** What the form shows: the draft, else the stored values. */
  readonly values = computed<TransactionEditableFields | null>(() => {
    const row: TransactionRow | null = this.row();
    if (row === null) return null;
    const draft: TransactionDraft | null = this.draft();
    return draft?.id === row.id ? draft.next : editableOf(row);
  });
  readonly dirty = computed<boolean>(() => {
    const draft: TransactionDraft | null = this.draft();
    return draft !== null && draft.id === this.row()?.id && !sameFields(draft.base, draft.next);
  });
  readonly saving = signal<boolean>(false);
  readonly failure = signal<SaveFailure | null>(null);

  /** The category for all ticked transactions: `null` = none, `undefined` = not chosen yet. */
  readonly bulkCategory = signal<number | null | undefined>(undefined);
  readonly bulkSaving = signal<boolean>(false);
  readonly bulkFailure = signal<BulkFailure | null>(null);

  /** Set by a command, cleared by the panel once it has focused the field. */
  readonly focusRequest = signal<EditorField | null>(null);

  constructor() {
    const unregister: () => void = this.guard.register({
      subject: computed<string>(() => this.subject()),
      dirty: this.dirty,
      saving: this.saving,
      // The draft may be gone already, when the role was taken away while the question was open.
      save: (): Promise<boolean> => (this.dirty() ? this.save() : Promise.resolve(true)),
      discard: (): void => this.discard(),
    });
    inject(DestroyRef).onDestroy(unregister);
    // Input that can no longer be saved must not keep the user on the page.
    effect((): void => {
      if (this.me.canEdit()) return;
      untracked((): void => {
        this.discard();
        this.bulkCategory.set(undefined);
        this.bulkFailure.set(null);
      });
    });
  }

  /** Makes a transaction the active one, unless the user wants to keep editing the current one. */
  async activate(id: number): Promise<boolean> {
    if (id === this.selection.transactionId()) return true;
    if (!(await this.guard.mayLeave())) return false;
    this.discard();
    this.selection.transactionId.set(id);
    return true;
  }

  /** The Edit and Assign commands: shows the transaction in the panel, ready for input. */
  async open(id: number, field: EditorField): Promise<void> {
    if (!(await this.activate(id))) return;
    // Several ticked transactions would be shown instead.
    if (this.rows().length > 0) this.selection.clearTicks();
    this.show(field);
  }

  /** Assign for several ticked transactions. */
  openTicked(): void {
    if (this.rows().length === 0) throw new Error('fewer than two transactions are ticked');
    this.show('category');
  }

  edit(change: Partial<TransactionEditableFields>): void {
    const row: TransactionRow | null = this.row();
    const values: TransactionEditableFields | null = this.values();
    if (row === null || values === null) throw new Error('no transaction to edit');
    const draft: TransactionDraft | null = this.draft();
    const next: TransactionEditableFields = { ...values, ...change };
    this.draft.set({
      id: row.id,
      base: draft?.id === row.id ? draft.base : editableOf(row),
      next: { ...next, comment: normalizeComment(next.comment) },
    });
  }

  discard(): void {
    this.draft.set(null);
    this.failure.set(null);
  }

  /** After a conflict: gives up the input and shows what is stored now. */
  loadCurrent(): void {
    this.discard();
    this.bulkFailure.set(null);
    this.finance.reload();
  }

  /**
   * Resolves to whether it was saved. The request goes on when the view closes: the store applies a
   * confirmed save on its own.
   */
  save(): Promise<boolean> {
    if (this.running !== null) return this.running;
    const draft: TransactionDraft | null = this.draft();
    if (draft === null || !this.dirty()) throw new Error('nothing to save');
    this.saving.set(true);
    this.failure.set(null);
    this.running = this.settle(
      this.finance.saveTransaction(draft.id, { expected: draft.base, next: draft.next }),
      (cause: unknown): void =>
        this.failure.set({ kind: toSaveError(cause), traceId: traceIdOf(cause) }),
    ).then((saved: boolean): boolean => {
      this.running = null;
      this.saving.set(false);
      if (saved) this.draft.set(null);
      return saved;
    });
    return this.running;
  }

  async saveTicked(): Promise<void> {
    const category: number | null | undefined = this.bulkCategory();
    if (category === undefined) throw new Error('no category chosen');
    // A second click before the disabled button repaints.
    if (this.bulkSaving()) return;
    const rows: readonly TransactionRow[] = this.rows();
    this.bulkSaving.set(true);
    this.bulkFailure.set(null);
    const saved: boolean = await this.settle(
      this.finance.assignCategory(rows, category),
      (cause: unknown): void =>
        this.bulkFailure.set({
          kind: toSaveError(cause),
          traceId: traceIdOf(cause),
          conflicts: conflictCountOf(cause),
        }),
    );
    this.bulkSaving.set(false);
    if (!saved) return;
    this.rebase(rows, category);
    this.bulkCategory.set(undefined);
    this.selection.clearTicks();
  }

  /** The draft of a transaction that was just assigned in bulk starts from the new category. */
  private rebase(rows: readonly TransactionRow[], category: number | null): void {
    const draft: TransactionDraft | null = this.draft();
    if (draft === null || !rows.some((row: TransactionRow): boolean => row.id === draft.id)) return;
    const untouched: boolean = draft.next.category_id === draft.base.category_id;
    this.draft.set({
      ...draft,
      base: { ...draft.base, category_id: category },
      next: untouched ? { ...draft.next, category_id: category } : draft.next,
    });
  }

  private async settle(
    request: Observable<void>,
    onError: (cause: unknown) => void,
  ): Promise<boolean> {
    try {
      await firstValueFrom(request, { defaultValue: undefined });
      return true;
    } catch (cause: unknown) {
      onError(cause);
      // The message is in the panel, which may be closed or behind another tab by now.
      if (this.docking.narrow() !== null) this.docking.showPanel(TRANSACTION_PANEL_ID);
      return false;
    }
  }

  private show(field: EditorField): void {
    this.docking.showPanel(TRANSACTION_PANEL_ID);
    this.focusRequest.set(field);
  }

  private subject(): string {
    const row: TransactionRow | null = this.row();
    return row?.counterparty_name ?? row?.purpose ?? this.i18n.t('transactionPanel.unnamed');
  }
}
