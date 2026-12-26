import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  ElementRef,
  afterRenderEffect,
  inject,
} from '@angular/core';
import { TranslationService } from '../../../core/services/translation.service';
import { BankSyncs, type SyncPrompt } from '../bank-syncs.service';
import { SyncPromptComponent } from './sync-prompt.component';

/**
 * The card in the corner of every view where a sync gets the PIN and the TAN it needs. It is not
 * modal, so it stays while the user moves on to another view. Several waiting connections are
 * handled one after the other; the hidden ones stay rendered, which keeps what was typed.
 */
@Component({
  selector: 'app-tan-card',
  templateUrl: './tan-card.component.html',
  styleUrl: './tan-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'closeCurrent()' },
  imports: [SyncPromptComponent],
})
export class TanCardComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly syncs = inject(BankSyncs);
  private readonly host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);
  /** What had the focus before a command moved it into the card. */
  private opener: Element | null = null;

  constructor() {
    afterRenderEffect((): void => {
      const prompt: SyncPrompt | null = this.syncs.current();
      if (prompt === null || !this.syncs.focusRequest()) return;
      if (!this.hasFocus()) this.opener = this.document.activeElement;
      const card: HTMLElement | null = this.host.querySelector<HTMLElement>(
        `[data-prompt="${prompt.key}"]`,
      );
      if (card === null) throw new Error(`the prompt ${prompt.key} is not rendered`);
      const target: HTMLElement | null =
        card.querySelector<HTMLElement>('input') ?? card.querySelector<HTMLElement>('h2');
      target?.focus();
      this.syncs.focusRequest.set(false);
    });
  }

  /** The others, so that the user can see and choose them. */
  protected waiting(prompt: SyncPrompt): readonly SyncPrompt[] {
    return this.syncs.prompts().filter((other: SyncPrompt): boolean => other !== prompt);
  }

  protected close(prompt: SyncPrompt): void {
    const hadFocus: boolean = this.hasFocus() && prompt === this.syncs.current();
    this.syncs.close(prompt.key);
    if (!hadFocus) return;
    const next: SyncPrompt | null = this.syncs.current();
    if (next !== null) this.syncs.show(next.key);
    else if (this.opener instanceof HTMLElement) this.opener.focus();
  }

  protected closeCurrent(): void {
    const prompt: SyncPrompt | null = this.syncs.current();
    if (prompt !== null) this.close(prompt);
  }

  private hasFocus(): boolean {
    return this.host.contains(this.document.activeElement);
  }
}
