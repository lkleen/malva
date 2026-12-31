import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslationService } from '../../../core/services/translation.service';
import { APP_DIALOG_CLASS } from '../../../shared/dialog/dialog-classes';

/** Texts already translated; the locale cannot change while the dialog is open. */
export interface ConfirmDialogData {
  readonly title: string;
  readonly text: string;
  readonly confirmLabel: string;
}

export const CONFIRM_DIALOG_TITLE_ID = 'users-confirm-dialog-title';

/** Asks before a change to someone's access that is easy to trigger and hard to take back. */
@Component({
  selector: 'app-users-confirm-dialog',
  templateUrl: './confirm-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: APP_DIALOG_CLASS },
})
export class ConfirmDialogComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly data: ConfirmDialogData = inject<ConfirmDialogData>(DIALOG_DATA);
  protected readonly titleId: string = CONFIRM_DIALOG_TITLE_ID;
  private readonly dialogRef: DialogRef<boolean, ConfirmDialogComponent> =
    inject<DialogRef<boolean, ConfirmDialogComponent>>(DialogRef);

  protected close(confirmed: boolean): void {
    this.dialogRef.close(confirmed);
  }
}
