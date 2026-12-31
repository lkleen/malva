import { Dialog } from '@angular/cdk/dialog';
import { DOCUMENT, DestroyRef, Injectable, type Signal, inject } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { MeService } from '../services/me.service';
import {
  APP_DIALOG_BACKDROP_CLASS,
  APP_DIALOG_PANEL_CLASS,
} from '../../shared/dialog/dialog-classes';
import {
  UNSAVED_DIALOG_TITLE_ID,
  UnsavedDialogComponent,
  type UnsavedChoice,
  type UnsavedDialogData,
} from './unsaved-dialog/unsaved-dialog.component';

/** Input in a panel that is not saved yet. A panel, unlike a dialog, does not keep the user there. */
export interface Draft {
  /** What is being edited, for the question whether to keep it. */
  readonly subject: Signal<string>;
  readonly dirty: Signal<boolean>;
  readonly saving: Signal<boolean>;
  /** Resolves to whether it was saved; answers the running save while there is one. */
  save(): Promise<boolean>;
  discard(): void;
}

/**
 * Keeps unsaved input from getting lost: whatever would replace or close an edited record asks
 * {@link mayLeave} first. Leaving the page and closing the browser tab are covered, too.
 */
@Injectable({ providedIn: 'root' })
export class DraftGuard {
  private readonly dialog = inject(Dialog);
  private readonly drafts = new Set<Draft>();
  private asking: Promise<boolean> | null = null;

  constructor() {
    const window: Window | null = inject(DOCUMENT).defaultView;
    if (window === null) throw new Error('no window to guard');
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (this.open().length > 0) event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    inject(DestroyRef).onDestroy((): void =>
      window.removeEventListener('beforeunload', onBeforeUnload),
    );
  }

  /** Watches a draft until the returned function is called. */
  register(draft: Draft): () => void {
    this.drafts.add(draft);
    return (): void => void this.drafts.delete(draft);
  }

  /**
   * Whether the edited record may be left: nothing is open, or the user saved or discarded it. Asks
   * about every open draft, or only about `draft` when the others stay as they are.
   */
  mayLeave(draft?: Draft): Promise<boolean> {
    // A second click while the question is open gets the same answer.
    this.asking ??= this.settleAll(draft).finally((): void => {
      this.asking = null;
    });
    return this.asking;
  }

  private open(): readonly Draft[] {
    return [...this.drafts].filter((draft: Draft): boolean => draft.dirty());
  }

  private async settleAll(only?: Draft): Promise<boolean> {
    for (const draft of this.open()) {
      if (only !== undefined && draft !== only) continue;
      if (draft.saving() && (await draft.save())) continue;
      if (!(await this.ask(draft))) return false;
    }
    return true;
  }

  private async ask(draft: Draft): Promise<boolean> {
    const data: UnsavedDialogData = { subject: draft.subject() };
    const choice: UnsavedChoice | undefined = await firstValueFrom(
      this.dialog.open<UnsavedChoice, UnsavedDialogData>(UnsavedDialogComponent, {
        data,
        role: 'alertdialog',
        ariaLabelledBy: UNSAVED_DIALOG_TITLE_ID,
        panelClass: APP_DIALOG_PANEL_CLASS,
        backdropClass: APP_DIALOG_BACKDROP_CLASS,
      }).closed,
    );
    if (choice === 'save') return draft.save();
    if (choice === 'discard') {
      draft.discard();
      return true;
    }
    return false; // Keep editing, also on Escape.
  }
}

/**
 * For the routes of views with editable panels. A user who lost access is let go without a question:
 * nothing can be saved any more, and the data must not stay on screen behind a dialog.
 */
export const draftGuard: CanDeactivateFn<unknown> = (): boolean | Promise<boolean> =>
  !inject(MeService).navigable() || inject(DraftGuard).mayLeave();
