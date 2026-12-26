import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { DestroyRef, Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import {
  APP_DIALOG_BACKDROP_CLASS,
  APP_DIALOG_PANEL_CLASS,
} from '../../shared/dialog/dialog-classes';
import { SETUP_WIZARD_TITLE_ID, SetupWizardComponent } from './setup-wizard/setup-wizard.component';

/**
 * Opens the wizard that sets up a bank connection. Provided by the page that offers it, so that it
 * closes with the page.
 */
@Injectable()
export class BankConnectionDialogs {
  private readonly dialog = inject(Dialog);
  private readonly open = new Set<DialogRef<unknown>>();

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

  private track<R>(ref: DialogRef<R>): Observable<R | undefined> {
    this.open.add(ref as DialogRef<unknown>);
    ref.closed.subscribe((): void => {
      this.open.delete(ref as DialogRef<unknown>);
    });
    return ref.closed;
  }
}
