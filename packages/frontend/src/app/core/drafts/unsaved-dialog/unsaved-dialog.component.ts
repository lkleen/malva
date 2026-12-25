import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { APP_DIALOG_CLASS } from '../../../shared/dialog/dialog-classes';
import { TranslationService } from '../../services/translation.service';

export type UnsavedChoice = 'save' | 'discard' | 'keep';

export interface UnsavedDialogData {
  readonly subject: string;
}

export const UNSAVED_DIALOG_TITLE_ID = 'unsaved-dialog-title';

/** Asks what to do with input that would get lost. */
@Component({
  selector: 'app-unsaved-dialog',
  templateUrl: './unsaved-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: APP_DIALOG_CLASS },
})
export class UnsavedDialogComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly data: UnsavedDialogData = inject<UnsavedDialogData>(DIALOG_DATA);
  protected readonly titleId: string = UNSAVED_DIALOG_TITLE_ID;
  private readonly dialogRef: DialogRef<UnsavedChoice, UnsavedDialogComponent> =
    inject<DialogRef<UnsavedChoice, UnsavedDialogComponent>>(DialogRef);

  protected choose(choice: UnsavedChoice): void {
    this.dialogRef.close(choice);
  }
}
