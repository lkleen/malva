import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { DestroyRef, Injectable, inject } from '@angular/core';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import type { Observable } from 'rxjs';
import {
  APP_DIALOG_BACKDROP_CLASS,
  APP_DIALOG_PANEL_CLASS,
} from '../../shared/dialog/dialog-classes';
import {
  CONNECTION_SETTINGS_REMOVE_ID,
  CONNECTION_SETTINGS_TITLE_ID,
  ConnectionSettingsComponent,
  type ConnectionSettingsData,
} from './connection-settings/connection-settings.component';
import { SETUP_WIZARD_TITLE_ID, SetupWizardComponent } from './setup-wizard/setup-wizard.component';
import {
  TAN_DIALOG_TITLE_ID,
  TanDialogComponent,
  type TanDialogData,
} from './tan-dialog/tan-dialog.component';

/**
 * Opens the bank-connection dialogs: the setup wizard, a connection's settings and the TAN dialog.
 * Provided by the page that offers them, so every dialog closes with the page.
 */
@Injectable()
export class BankConnectionDialogs {
  private readonly dialog = inject(Dialog);
  private readonly open: Set<DialogRef<unknown>> = new Set();

  constructor() {
    inject(DestroyRef).onDestroy((): void => {
      for (const ref of this.open) ref.close();
    });
  }

  /** Emits once on close: the new connection's id, or `undefined` when none was created. */
  openWizard(): Observable<number | undefined> {
    return this.track(
      this.dialog.open<number>(SetupWizardComponent, {
        ariaLabelledBy: SETUP_WIZARD_TITLE_ID,
        panelClass: APP_DIALOG_PANEL_CLASS,
        backdropClass: APP_DIALOG_BACKDROP_CLASS,
        // The wizard moves focus to each step's heading itself.
        autoFocus: false,
      }),
    );
  }

  /** `confirmRemove` opens it at the removal confirmation (the ⋮ menu's "Remove"). */
  openSettings(connection: BankConnection, confirmRemove: boolean): Observable<void | undefined> {
    return this.track(
      this.dialog.open<void, ConnectionSettingsData>(ConnectionSettingsComponent, {
        data: { connection, confirmRemove },
        ariaLabelledBy: CONNECTION_SETTINGS_TITLE_ID,
        panelClass: APP_DIALOG_PANEL_CLASS,
        backdropClass: APP_DIALOG_BACKDROP_CLASS,
        autoFocus: confirmRemove ? `#${CONNECTION_SETTINGS_REMOVE_ID}` : 'first-tabbable',
      }),
    );
  }

  openTan(connection: BankConnection, start: boolean): Observable<void | undefined> {
    return this.track(
      this.dialog.open<void, TanDialogData>(TanDialogComponent, {
        data: { connection, start },
        ariaLabelledBy: TAN_DIALOG_TITLE_ID,
        panelClass: APP_DIALOG_PANEL_CLASS,
        backdropClass: APP_DIALOG_BACKDROP_CLASS,
      }),
    );
  }

  private track<R>(ref: DialogRef<R>): Observable<R | undefined> {
    this.open.add(ref as DialogRef<unknown>);
    ref.closed.subscribe((): void => {
      this.open.delete(ref as DialogRef<unknown>);
    });
    return ref.closed;
  }
}
