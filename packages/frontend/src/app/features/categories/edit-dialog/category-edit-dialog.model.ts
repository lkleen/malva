import { HttpErrorResponse } from '@angular/common/http';
import type { Signal } from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type {
  CategoryCycleError,
  CategoryEditableFields,
  CategoryRow,
} from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type { Observable } from 'rxjs';
import type { CategorySave } from '../../../core/finance/category-save';
import { type RequestFailure } from '../../../core/utils/trace-id';

/**
 * What the category dialog reads and saves through (the `FinanceStore`). `saveCategory` answers the row as stored and, on success, has already
 * put it into `categories`.
 */
export interface CategoryEditSource {
  readonly categories: Signal<readonly CategoryRow[]>;
  readonly transactions: Signal<readonly TransactionRow[]>;
  readonly accounts: Signal<readonly AccountRow[]>;
  readonly accountsById: Signal<ReadonlyMap<number, AccountRow>>;
  readonly categoryPathsById: Signal<ReadonlyMap<number, string>>;
  saveCategory(save: CategorySave): Observable<CategoryRow>;
}

/**
 * What `CategoryDialogs` hands to the dialog.
 */
export type CategoryEditDialogData =
  | {
      readonly mode: 'create';
      readonly initial: CategoryEditableFields;
      readonly source: CategoryEditSource;
    }
  | { readonly mode: 'edit'; readonly category: CategoryRow; readonly source: CategoryEditSource };

/** Why a category save failed: changed elsewhere (409), a parent cycle (400), or anything else. */
export type CategorySaveError = 'conflict' | 'cycle' | 'generic';

/** The last failed save of the dialog. */
export interface CategorySaveFailure extends RequestFailure {
  readonly kind: CategorySaveError;
}

export function toCategorySaveError(cause: unknown): CategorySaveError {
  if (!(cause instanceof HttpErrorResponse)) return 'generic';
  if (cause.status === 409) return 'conflict';
  const body: Partial<CategoryCycleError> | null =
    cause.error as Partial<CategoryCycleError> | null;
  return cause.status === 400 && body?.error === 'cycle' ? 'cycle' : 'generic';
}
