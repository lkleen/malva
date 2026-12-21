import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import type { TanAnswerRequest, TanChallenge } from '@malva/shared/contracts/bank-connections';
import { TranslationService } from '../../../core/services/translation.service';

let nextId: number = 0;

/**
 * One open TAN challenge: the photoTAN image and a TAN field, a TAN field alone (SMS, mobile), or
 * "approve in your app" with an "I approved it" button (decoupled; the caller keeps polling
 * meanwhile). The typed TAN lives only in this field and is cleared once it is sent.
 * Used by step 3 of the setup wizard and by the TAN dialog.
 */
@Component({
  selector: 'app-tan-challenge',
  templateUrl: './tan-challenge.component.html',
  styleUrl: './tan-challenge.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TanChallengeComponent {
  protected readonly i18n = inject(TranslationService);

  readonly challenge = input.required<TanChallenge>();
  /** A request is in flight: the buttons are disabled. */
  readonly busy = input<boolean>(false);
  readonly answer = output<TanAnswerRequest>();

  protected readonly tanId: string = `tan-challenge-${nextId++}`;
  protected readonly tan = signal<string>('');
  protected readonly canSubmit = computed<boolean>(() => !this.busy() && this.tan().trim() !== '');

  protected onInput(event: Event): void {
    const target: EventTarget | null = event.target;
    if (!(target instanceof HTMLInputElement)) throw new Error('expected an input event');
    this.tan.set(target.value);
  }

  protected submit(event: Event): void {
    event.preventDefault();
    if (!this.canSubmit()) return;
    const tan: string = this.tan().trim();
    this.tan.set('');
    this.answer.emit({ tan });
  }

  protected approved(): void {
    this.answer.emit({});
  }
}
