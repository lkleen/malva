import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type {
  BankConnection,
  ConnectionSyncState,
  SyncNowRequest,
  TanAnswerRequest,
  TanChallenge,
} from '@malva/shared/contracts/bank-connections';
import { TranslationService } from '../../../core/services/translation.service';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { APP_DIALOG_CLASS } from '../../../shared/dialog/dialog-classes';
import { bankConnectionFailureOf, type BankConnectionFailure } from '../bank-connection-errors';
import { BankConnectionsService } from '../bank-connections.service';
import { TanChallengeComponent } from './tan-challenge.component';

/** The `ariaLabelledBy` target of the dialog. */
export const TAN_DIALOG_TITLE_ID = 'tan-dialog-title';

export interface TanDialogData {
  readonly connection: BankConnection;
  /**
   * `true`: start a sync ("Sync now" without a stored PIN, TAN renewal), asking for the PIN first
   * when none is stored. `false`: follow the run that is going and answer its challenge.
   */
  readonly start: boolean;
}

type TanDialogPhase = 'pin' | 'starting' | 'challenge' | 'waiting' | 'ended';

/**
 * Starts or follows a sync of one connection and answers the bank's TAN challenge. Closes by
 * itself when the run ends without a problem; a problem stays on screen until the user closes it.
 * The PIN lives only in its field and is cleared as soon as it is sent.
 */
@Component({
  selector: 'app-tan-dialog',
  templateUrl: './tan-dialog.component.html',
  styleUrl: './tan-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: APP_DIALOG_CLASS },
  imports: [TanChallengeComponent, TraceIdComponent],
})
export class TanDialogComponent {
  protected readonly i18n = inject(TranslationService);
  private readonly data: TanDialogData = inject<TanDialogData>(DIALOG_DATA);
  private readonly dialogRef: DialogRef<void, TanDialogComponent> =
    inject<DialogRef<void, TanDialogComponent>>(DialogRef);
  private readonly service = inject(BankConnectionsService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly titleId: string = TAN_DIALOG_TITLE_ID;
  protected readonly pinId: string = 'tan-dialog-pin';
  protected readonly connection: BankConnection = this.data.connection;

  protected readonly pin = signal<string>('');
  protected readonly needsPin = signal<boolean>(this.data.start && !this.data.connection.has_pin);
  protected readonly starting = signal<boolean>(false);
  protected readonly answering = signal<boolean>(false);
  /** A run of this connection is known to go (started here, or followed). */
  private readonly following = signal<boolean>(!this.data.start);
  protected readonly failure = signal<BankConnectionFailure | null>(null);

  private readonly state = computed<ConnectionSyncState | undefined>(() =>
    this.service.syncStates().get(this.connection.id),
  );
  protected readonly challenge = computed<TanChallenge | null>(
    () => this.state()?.challenge ?? null,
  );
  protected readonly phase = computed<TanDialogPhase>(() => {
    if (this.needsPin()) return 'pin';
    if (this.starting()) return 'starting';
    if (this.challenge() !== null) return 'challenge';
    if (this.following() && this.state() !== undefined) return 'waiting';
    return 'ended';
  });

  constructor() {
    if (this.data.start && this.data.connection.has_pin) this.start({});
    effect((): void => {
      // The followed run ended: nothing left to do here unless a problem is shown.
      if (this.phase() === 'ended' && this.following() && this.failure() === null) {
        this.dialogRef.close();
      }
    });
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
      .answerTan(this.connection.id, request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (): void => this.answering.set(false),
        error: (cause: unknown): void => {
          this.answering.set(false);
          this.failure.set(bankConnectionFailureOf(cause));
        },
      });
  }

  protected close(): void {
    this.dialogRef.close();
  }

  private start(request: SyncNowRequest): void {
    this.starting.set(true);
    this.failure.set(null);
    this.service
      .startSync(this.connection.id, request)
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
          // `busy`: another run goes; the service follows it, and so does this dialog.
          if (failure.code === 'busy') this.following.set(true);
          if (failure.code === 'pin-required' || failure.code === 'pin-rejected') {
            this.needsPin.set(true);
          }
        },
      });
  }
}
