import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type OnInit,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type {
  ConnectionSyncState,
  SyncNowRequest,
  TanAnswerRequest,
  TanChallenge,
} from '@malva/shared/contracts/bank-connections';
import { TranslationService } from '../../../core/services/translation.service';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { bankConnectionFailureOf, type BankConnectionFailure } from '../bank-connection-errors';
import { BankConnectionsService } from '../bank-connections.service';
import type { SyncPrompt } from '../bank-syncs.service';
import { TanChallengeComponent } from './tan-challenge.component';

type SyncPromptPhase = 'pin' | 'starting' | 'challenge' | 'waiting' | 'ended';

/**
 * Starts or follows a sync of one connection and answers the bank's TAN challenge. Asks to be
 * closed when the run ends without a problem; a problem stays on screen until the user closes it.
 * The PIN lives only in its field and is cleared as soon as it is sent.
 */
@Component({
  selector: 'app-sync-prompt',
  templateUrl: './sync-prompt.component.html',
  styleUrl: './sync-prompt.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TanChallengeComponent, TraceIdComponent],
})
export class SyncPromptComponent implements OnInit {
  protected readonly i18n = inject(TranslationService);
  private readonly service = inject(BankConnectionsService);
  private readonly destroyRef = inject(DestroyRef);

  readonly prompt = input.required<SyncPrompt>();
  /** The run ended without a problem, so there is nothing left to do here. */
  readonly finished = output<void>();

  protected readonly pinId = computed<string>(() => `sync-prompt-pin-${this.prompt().key}`);

  protected readonly pin = signal<string>('');
  protected readonly needsPin = signal<boolean>(false);
  protected readonly starting = signal<boolean>(false);
  protected readonly answering = signal<boolean>(false);
  /** A run of this connection is known to go (started here, or followed). */
  private readonly following = signal<boolean>(false);
  protected readonly failure = signal<BankConnectionFailure | null>(null);

  private readonly state = computed<ConnectionSyncState | undefined>(() =>
    this.service.syncStates().get(this.prompt().connection.id),
  );
  protected readonly challenge = computed<TanChallenge | null>(
    () => this.state()?.challenge ?? null,
  );
  protected readonly phase = computed<SyncPromptPhase>(() => {
    if (this.needsPin()) return 'pin';
    if (this.starting()) return 'starting';
    if (this.challenge() !== null) return 'challenge';
    if (this.following() && this.state() !== undefined) return 'waiting';
    return 'ended';
  });

  constructor() {
    effect((): void => {
      // The followed run ended: nothing left to do here unless a problem is shown.
      if (this.phase() === 'ended' && this.following() && this.failure() === null) {
        this.finished.emit();
      }
    });
  }

  ngOnInit(): void {
    const { start, connection } = this.prompt();
    this.following.set(!start);
    if (start && connection.has_pin) this.start({});
    else this.needsPin.set(start);
  }

  protected onPinInput(event: Event): void {
    const target: EventTarget | null = event.target;
    if (!(target instanceof HTMLInputElement)) throw new Error('expected an input event');
    this.pin.set(target.value);
  }

  protected submitPin(event: Event): void {
    event.preventDefault();
    const pin: string = this.pin();
    if (pin === '' || this.starting()) return;
    this.pin.set('');
    this.needsPin.set(false);
    this.start({ pin });
  }

  protected answer(request: TanAnswerRequest): void {
    if (this.answering()) return;
    this.answering.set(true);
    this.failure.set(null);
    this.service
      .answerTan(this.prompt().connection.id, request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (): void => this.answering.set(false),
        error: (cause: unknown): void => {
          this.answering.set(false);
          this.failure.set(bankConnectionFailureOf(cause));
        },
      });
  }

  private start(request: SyncNowRequest): void {
    this.starting.set(true);
    this.failure.set(null);
    this.service
      .startSync(this.prompt().connection.id, request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (): void => {
          this.starting.set(false);
          this.following.set(true);
        },
        error: (cause: unknown): void => {
          const failure: BankConnectionFailure = bankConnectionFailureOf(cause);
          this.starting.set(false);
          this.failure.set(failure);
          // `busy`: another run goes; the service follows it, and so does this prompt.
          if (failure.code === 'busy') this.following.set(true);
          if (failure.code === 'pin-required' || failure.code === 'pin-rejected') {
            this.needsPin.set(true);
          }
        },
      });
  }
}
