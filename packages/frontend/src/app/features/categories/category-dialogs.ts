import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { DestroyRef, Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { CategoryEditableFields, CategoryRow } from '@malva/shared/contracts/categories';
import {
  APP_DIALOG_BACKDROP_CLASS,
  APP_DIALOG_PANEL_CLASS,
  APP_DIALOG_PANEL_WIDE_CLASS,
} from '../../shared/dialog/dialog-classes';
import { CATEGORY_NAME_ID } from './category-form/category-form.component';
import {
  CATEGORY_CREATE_TITLE_ID,
  CategoryCreateDialogComponent,
} from './create-dialog/category-create-dialog.component';

/**
 * Opens the dialog that creates a category. Provided by the page that offers it, so the dialog closes
 * with the page and at most one is open.
 */
@Injectable()
export class CategoryDialogs {
  private readonly dialog = inject(Dialog);
  private ref: DialogRef<CategoryRow> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy((): void => this.ref?.close());
  }

  /**
   * A new category, prefilled with `initial` (nothing is stored until Create). Emits once when the
   * dialog closes: the created category as stored, or `undefined` when nothing was created.
   */
  openCreate(initial: CategoryEditableFields): Observable<CategoryRow | undefined> {
    this.ref?.close();
    const ref: DialogRef<CategoryRow> = this.dialog.open<CategoryRow, CategoryEditableFields>(
      CategoryCreateDialogComponent,
      {
        data: initial,
        ariaLabelledBy: CATEGORY_CREATE_TITLE_ID,
        panelClass: [APP_DIALOG_PANEL_CLASS, APP_DIALOG_PANEL_WIDE_CLASS],
        backdropClass: APP_DIALOG_BACKDROP_CLASS,
        autoFocus: `#${CATEGORY_NAME_ID}`,
      },
    );
    this.ref = ref;
    ref.closed.subscribe((): void => {
      if (this.ref === ref) this.ref = null;
    });
    return ref.closed;
  }
}
