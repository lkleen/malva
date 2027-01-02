import { DatePipe, formatDate } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type {
  BankConnection,
  ConnectionSyncState,
  TanAnswerRequest,
  TanChallenge,
} from '@malva/shared/contracts/bank-connections';
import type { TranslationKey } from '../../../core/models/translation.model';
import { LocaleService } from '../../../core/services/locale.service';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import type { RequestFailure } from '../../../core/utils/trace-id';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import {
  syncFailureOf,
  type BankConnectionFailure,
} from '../../bank-connections/bank-connection-errors';
import { BankConnectionsService } from '../../bank-connections/bank-connections.service';
import { BankConnectionsView, type SyncPart } from '../../bank-connections/bank-connections.view';
import { BankSyncs } from '../../bank-connections/bank-syncs.service';
import { ConnectionStatusComponent } from '../../bank-connections/connection-status/connection-status.component';
import { TanChallengeComponent } from '../../bank-connections/tan-challenge/tan-challenge.component';
import { ConnectionEditor } from '../connection-panel/connection-editor';
import {
  syncSteps,
  type SyncBankMessage,
  type SyncStep,
  type SyncStepMark,
  type SyncStepMessage,
} from './sync-steps';

const MARK_KEYS: Readonly<Record<SyncStepMark, TranslationKey>> = {
  done: 'syncPanel.mark.done',
  running: 'syncPanel.mark.running',
  failed: 'syncPanel.mark.failed',
};

/** What the user can do about a run that failed. */
type Remedy = 'sync' | 'pin' | 'none';

/**
 * The sync of one connection: what it needs from the user (the PIN, a TAN), why it failed, and the
 * messages of the running or the last run. The same connection for the lifetime of the component.
 * The PIN lives only in its field here and is cleared as soon as it is sent.
 */
@Component({
  selector: 'app-sync-progress',
  templateUrl: './sync-progress.component.html',
  styleUrl: './sync-progress.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConnectionStatusComponent, DatePipe, TanChallengeComponent, TraceIdComponent],
})
export class SyncProgressComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  protected readonly me = inject(MeService);
  protected readonly view = inject(BankConnectionsView);
  protected readonly editor = inject(ConnectionEditor);
  protected readonly service = inject(BankConnectionsService);
  protected readonly syncs = inject(BankSyncs);
  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');
  private readonly pinField = viewChild<ElementRef<HTMLInputElement>>('pinField');
  private readonly host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** The user has just answered a question here, so the focus belongs here. */
  private answered: boolean = false;

  readonly connection = input.required<BankConnection>();

  protected readonly markKeys: Readonly<Record<SyncStepMark, TranslationKey>> = MARK_KEYS;
  protected readonly pin = signal<string>('');

  protected readonly state = computed<ConnectionSyncState | undefined>(() =>
    this.service.latestStates().get(this.connection().id),
  );
  protected readonly failure = computed<BankConnectionFailure | undefined>(() =>
    this.syncs.failures().get(this.connection().id),
  );
  protected readonly stateFailure = computed<RequestFailure | undefined>(() =>
    this.service.stateFailures().get(this.connection().id),
  );
  protected readonly asksPin = computed<boolean>(() => this.syncs.asksPin(this.connection()));
  /** Accepted by the server or not yet: there is nothing to report about the run so far. */
  protected readonly starting = computed<boolean>(() => {
    const state: ConnectionSyncState | undefined = this.state();
    return (
      this.syncs.starting().has(this.connection().id) ||
      (state?.running === true && state.messages.length === 0)
    );
  });
  protected readonly challenge = computed<TanChallenge | null>(
    () => this.state()?.challenge ?? null,
  );
  protected readonly steps = computed<readonly SyncStep[]>(() =>
    syncSteps(this.state()?.messages ?? []),
  );
  /** How many days the sync fetched again although it had them already; 0 when it did not. */
  protected readonly overlapDays = computed<number>(() =>
    Math.max(
      0,
      ...this.steps().map((step: SyncStep): number =>
        step.message?.kind === 'fetched' ? step.message.overlap_days : 0,
      ),
    ),
  );
  /** The last state is known without any messages, and nothing else is on screen. */
  protected readonly nothingToShow = computed<boolean>(() => {
    const state: ConnectionSyncState | undefined = this.state();
    if (this.asksPin() || this.failure() !== undefined) return false;
    return state !== undefined && !state.running && state.messages.length === 0;
  });
  /** Why the last run failed; a newer problem or question takes its place. */
  protected readonly runFailure = computed<BankConnectionFailure | null>(() => {
    const state: ConnectionSyncState | undefined = this.state();
    if (state === undefined || state.running || this.asksPin()) return null;
    if (this.failure() !== undefined) return null;
    const last: SyncStepMessage | null = this.steps().at(-1)?.message ?? null;
    return last?.kind === 'failed' ? syncFailureOf(last.error, last.trace_id) : null;
  });
  /** The stored PIN must not be sent again once it was refused: the bank would lock the login. */
  protected readonly remedy = computed<Remedy>(() => {
    const { has_pin, paused_reason }: BankConnection = this.connection();
    if (paused_reason !== 'pin-rejected' || !has_pin) return 'sync';
    return this.me.isOwner() ? 'pin' : 'none';
  });

  constructor() {
    // A typed PIN must not survive the question for it, nor the role.
    effect((): void => {
      if (!this.asksPin() || !this.me.canEdit()) untracked((): void => this.pin.set(''));
    });
    afterRenderEffect((): void => {
      const part: SyncPart | null = this.view.focusRequest();
      if (part === null) return;
      const field: ElementRef<HTMLInputElement> | undefined = this.pinField();
      if (part === 'pin' && this.asksPin() && field === undefined) return; // Again once it is there.
      const target: ElementRef<HTMLElement> = (part === 'pin' ? field : undefined) ?? this.title();
      this.view.focusRequest.set(null);
      // After the panel has come to the front, which takes the focus along.
      setTimeout((): void => target.nativeElement.focus());
    });
    // The field or button used last goes away with the question it belongs to.
    afterRenderEffect((): void => {
      if (this.asksPin() || this.challenge() !== null || !this.answered) return;
      this.answered = false;
      const { activeElement, body }: Document = this.host.ownerDocument;
      if (activeElement === null || activeElement === body) this.title().nativeElement.focus();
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
    if (pin === '') return;
    // The PIN goes to the server once; the form forgets it right away.
    this.pin.set('');
    this.answered = true;
    this.syncs.syncWithPin(this.connection(), pin);
  }

  protected answer(request: TanAnswerRequest): void {
    this.answered = true;
    this.syncs.answerTan(this.connection().id, request);
  }

  protected cancelPin(): void {
    this.answered = true;
    this.syncs.cancelPin(this.connection().id);
  }

  /** FinTS return codes have four digits, `0010` among them. */
  protected bankCode(answer: SyncBankMessage): string {
    return String(answer.code).padStart(4, '0');
  }

  protected textOf(message: SyncStepMessage, mark: SyncStepMark): string {
    switch (message.kind) {
      case 'connecting':
        return this.i18n.t(
          mark === 'done' ? 'syncPanel.step.connected' : 'syncPanel.step.connecting',
          { bank: this.connection().bank_name },
        );
      case 'tan-requested':
        return this.i18n.t('syncPanel.step.tanRequested');
      case 'tan-accepted':
        return this.i18n.t('syncPanel.step.tanAccepted');
      case 'fetching':
        return this.i18n.t('syncPanel.step.fetching', { account: message.account });
      case 'fetched':
        return this.fetchedText(message);
      case 'storing':
        return this.i18n.t(mark === 'done' ? 'syncPanel.step.stored' : 'syncPanel.step.storing');
      case 'done':
        if (message.new_count === 0) return this.i18n.t('syncPanel.step.doneNone');
        return message.new_count === 1
          ? this.i18n.t('syncPanel.step.doneOne')
          : this.i18n.t('syncPanel.step.doneMany', { count: message.new_count });
      case 'failed':
        return this.i18n.t('syncPanel.step.failed');
    }
  }

  private fetchedText(message: Extract<SyncStepMessage, { kind: 'fetched' }>): string {
    const { account, count, from } = message;
    if (from === null) {
      return count === 1
        ? this.i18n.t('syncPanel.step.fetchedAllOne', { account })
        : this.i18n.t('syncPanel.step.fetchedAllMany', { account, count });
    }
    const date: string = formatDate(from, 'mediumDate', this.locale());
    return count === 1
      ? this.i18n.t('syncPanel.step.fetchedOne', { account, date })
      : this.i18n.t('syncPanel.step.fetchedMany', { account, count, date });
  }
}
