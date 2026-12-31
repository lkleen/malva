import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import type { CategoryEditableFields, CategoryRow } from '@malva/shared/contracts/categories';
import { TaxDataService } from '../../../core/services/tax-data.service';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import { APP_DIALOG_CLASS } from '../../../shared/dialog/dialog-classes';
import type { CategoryFormState } from '../category-form/category-form-state';
import { CategoryFormComponent } from '../category-form/category-form.component';
import { CategoryForms } from '../category-form/category-forms.service';
import { CategoryMatchesComponent } from '../category-matches/category-matches.component';
import { CategoryProblemComponent } from '../category-form/category-problem.component';

/** The `ariaLabelledBy` target of the dialog. */
export const CATEGORY_CREATE_TITLE_ID = 'category-create-title';

/**
 * Creates a category, prefilled from a transaction, next to the transactions its pattern matches.
 * Closes with the category as stored, or with nothing on cancel.
 */
@Component({
  selector: 'app-category-create-dialog',
  templateUrl: './category-create-dialog.component.html',
  styleUrl: './category-create-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: APP_DIALOG_CLASS },
  imports: [CategoryFormComponent, CategoryMatchesComponent, CategoryProblemComponent],
})
export class CategoryCreateDialogComponent {
  protected readonly i18n = inject(TranslationService);
  private readonly dialogRef: DialogRef<CategoryRow, CategoryCreateDialogComponent> =
    inject<DialogRef<CategoryRow, CategoryCreateDialogComponent>>(DialogRef);

  protected readonly canEdit = inject(MeService).canEdit;
  protected readonly titleId: string = CATEGORY_CREATE_TITLE_ID;
  protected readonly state: CategoryFormState = inject(CategoryForms).create(
    inject<CategoryEditableFields>(DIALOG_DATA),
  );

  constructor() {
    // The tag is saved with the category; the form needs the tags and the sections first.
    inject(TaxDataService).ensureLoaded();
  }

  protected cancel(): void {
    this.dialogRef.close();
  }

  protected async save(): Promise<void> {
    // Escape and the backdrop must not close the dialog while the request is on its way.
    this.dialogRef.disableClose = true;
    const row: CategoryRow | null = await this.state.save();
    this.dialogRef.disableClose = false;
    if (row !== null) this.dialogRef.close(row);
  }
}
