import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  type OnInit,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type {
  BankConnection,
  SyncInterval,
  SyncRun,
  SyncRunStatus,
  TanMethodOption,
} from '@malva/shared/contracts/bank-connections';
import { filter } from 'rxjs';
import { FinanceStore } from '../../../core/finance/finance.store';
import { SelectionStore } from '../../../core/finance/selection.store';
import type { TranslationKey } from '../../../core/models/translation.model';
import { ApiService } from '../../../core/services/api.service';
import { LocaleService } from '../../../core/services/locale.service';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import { accountLabel } from '../../../core/utils/account-label';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { AccountLinksComponent } from '../../bank-connections/account-links/account-links.component';
import {
  BANK_CONNECTION_ERROR_KEYS,
  BANK_CONNECTION_FAILED_KEY,
  bankConnectionFailureOf,
  isBankConnectionErrorCode,
  type BankConnectionFailure,
} from '../../bank-connections/bank-connection-errors';
import { BankConnectionsService } from '../../bank-connections/bank-connections.service';
import { BankSyncs } from '../../bank-connections/bank-syncs.service';
import { INTERVALS, INTERVAL_LABEL_KEYS } from '../../bank-connections/sync-intervals';
import { ConnectionEditor, type ConnectionPart } from './connection-editor';

const RUN_STATUS_KEYS: Record<SyncRunStatus, TranslationKey> = {
  ok: 'bankConnections.runs.status.ok',
  failed: 'bankConnections.runs.status.failed',
  'tan-required': 'bankConnections.runs.status.tanRequired',
};

type PinMessage = 'bankConnections.pin.saved' | 'bankConnections.pin.forgotten';

/**
 * One bank connection: the login (read only), the stored PIN (change, forget), the TAN method and
 * the automatic sync (saved together), the linked accounts (edited with the wizard's account list),
 * the recent syncs and removing it. Every part saves on its own. What can be lost by leaving is kept
 * in the {@link ConnectionEditor}; the PIN lives only in its field here and is cleared once sent.
 * Only an owner can change anything; everyone else sees the values.
 */
@Component({
  selector: 'app-connection-form',
  templateUrl: './connection-form.component.html',
  styleUrl: './connection-form.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccountLinksComponent, DatePipe, TraceIdComponent],
})
export class ConnectionFormComponent implements OnInit {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  protected readonly editor = inject(ConnectionEditor);
  private readonly api = inject(ApiService);
  private readonly service = inject(BankConnectionsService);
  private readonly syncs = inject(BankSyncs);
  private readonly finance = inject(FinanceStore);
  private readonly selection = inject(SelectionStore);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  protected readonly isOwner = inject(MeService).isOwner;
  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');
  private readonly pinField = viewChild<ElementRef<HTMLInputElement>>('pinField');
  private readonly removeHeading = viewChild.required<ElementRef<HTMLElement>>('removeHeading');

  /** As stored; the same connection for the lifetime of the form. */
  readonly connection = input.required<BankConnection>();

  protected readonly intervals: readonly SyncInterval[] = INTERVALS;
  protected readonly intervalLabelKeys: Record<SyncInterval, TranslationKey> = INTERVAL_LABEL_KEYS;
  protected readonly runStatusKeys: Record<SyncRunStatus, TranslationKey> = RUN_STATUS_KEYS;
  protected readonly accountLabel: typeof accountLabel = accountLabel;

  // TAN method and interval
  protected readonly tanMethods = signal<readonly TanMethodOption[] | null>(null);
  protected readonly methodsFailure = signal<BankConnectionFailure | null>(null);
  protected readonly selectedMethod = computed<TanMethodOption | null>(
    () =>
      this.tanMethods()?.find(
        (m: TanMethodOption): boolean => m.id === this.editor.settings()?.tan_method,
      ) ?? null,
  );
  /** The current method's name, or its code until the methods are loaded. */
  protected readonly methodName = computed<string>(
    () => this.selectedMethod()?.name ?? this.connection().tan_method,
  );

  // PIN
  protected readonly editingPin = signal<boolean>(false);
  protected readonly pin = signal<string>('');
  protected readonly pinBusy = signal<boolean>(false);
  protected readonly pinFailure = signal<BankConnectionFailure | null>(null);
  protected readonly pinMessage = signal<PinMessage | null>(null);

  // Linked accounts
  protected readonly linked = computed<readonly AccountRow[]>(() =>
    this.finance
      .accounts()
      .filter(
        (account: AccountRow): boolean => account.bank_connection_id === this.connection().id,
      ),
  );
  /** The accounts a bank account may be linked to: this connection's and the unlinked ones. */
  protected readonly linkable = computed<readonly AccountRow[]>(() =>
    this.finance
      .accounts()
      .filter(
        (account: AccountRow): boolean =>
          account.bank_connection_id === null ||
          account.bank_connection_id === this.connection().id,
      ),
  );

  // Recent syncs
  protected readonly runs = signal<readonly SyncRun[] | null>(null);
  protected readonly runsFailed = signal<boolean>(false);

  // Remove
  protected readonly confirmingRemove = signal<boolean>(false);
  protected readonly removing = signal<boolean>(false);
  protected readonly removeFailure = signal<BankConnectionFailure | null>(null);

  constructor() {
    // A typed PIN or an open confirmation must not survive the loss of the role.
    effect((): void => {
      if (this.isOwner()) return;
      untracked((): void => {
        this.cancelPinEdit();
        this.cancelRemove();
      });
    });
    afterRenderEffect((): void => {
      const part: ConnectionPart | null = this.editor.focusRequest();
      if (part === null) return;
      if (part === 'pin' && !this.editingPin()) {
        this.startPinEdit();
        return; // Again once the field is there.
      }
      const target: ElementRef<HTMLElement> =
        (part === 'pin' ? this.pinField() : undefined) ?? this.title();
      this.editor.focusRequest.set(null);
      // After the panel has come to the front, which takes the focus along.
      setTimeout((): void => target.nativeElement.focus());
    });
  }

  ngOnInit(): void {
    const id: number = this.connection().id;
    // The methods are only needed to choose one, which only an owner may.
    if (this.isOwner()) this.loadTanMethods(id);
    this.loadRuns();
    this.service.runEnded
      .pipe(
        filter((ended: number): boolean => ended === id),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((): void => this.loadRuns());
  }

  private loadTanMethods(id: number): void {
    this.api
      .getBankConnectionTanMethods(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (methods: TanMethodOption[]): void => this.tanMethods.set(methods),
        error: (cause: unknown): void => this.methodsFailure.set(bankConnectionFailureOf(cause)),
      });
  }

  protected valueOf(event: Event): string {
    const target: EventTarget | null = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) {
      throw new Error('expected a form control event');
    }
    return target.value;
  }

  protected methodLabel(method: TanMethodOption): string {
    return method.supported
      ? method.name
      : this.i18n.t('bankConnections.tanMethod.unsupported', { method: method.name });
  }

  protected chooseMethod(event: Event): void {
    const id: string = this.valueOf(event);
    const method: TanMethodOption | undefined = this.tanMethods()?.find(
      (m: TanMethodOption): boolean => m.id === id,
    );
    if (method === undefined) throw new Error(`unknown TAN method "${id}"`);
    this.editor.editSettings({
      tan_method: method.id,
      tan_medium: method.media_required ? (method.media[0] ?? null) : null,
    });
  }

  // --- PIN ------------------------------------------------------------------------------------

  protected onPinInput(event: Event): void {
    this.pin.set(this.valueOf(event));
  }

  protected startPinEdit(): void {
    this.editingPin.set(true);
    this.pinMessage.set(null);
    this.pinFailure.set(null);
  }

  protected cancelPinEdit(): void {
    this.pin.set('');
    this.editingPin.set(false);
  }

  protected savePin(event: Event): void {
    event.preventDefault();
    const pin: string = this.pin();
    if (pin === '' || this.pinBusy()) return;
    // The PIN goes to the server once; the form forgets it right away.
    this.pin.set('');
    this.pinBusy.set(true);
    this.pinFailure.set(null);
    this.api
      .setBankConnectionPin(this.connection().id, { pin })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (): void => {
          this.pinBusy.set(false);
          this.editingPin.set(false);
          this.pinMessage.set('bankConnections.pin.saved');
          this.service.reload();
        },
        error: (cause: unknown): void => {
          this.pinBusy.set(false);
          this.pinFailure.set(bankConnectionFailureOf(cause));
        },
      });
  }

  protected forgetPin(): void {
    if (this.pinBusy()) return;
    this.pinBusy.set(true);
    this.pinFailure.set(null);
    this.pinMessage.set(null);
    this.api
      .forgetBankConnectionPin(this.connection().id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (): void => {
          this.pinBusy.set(false);
          this.pinMessage.set('bankConnections.pin.forgotten');
          // The backend turns automatic sync off with the PIN; an unsaved interval needs one, too.
          this.editor.discardSettings();
          this.service.reload();
        },
        error: (cause: unknown): void => {
          this.pinBusy.set(false);
          this.pinFailure.set(bankConnectionFailureOf(cause));
        },
      });
  }

  // --- Recent syncs ---------------------------------------------------------------------------

  private loadRuns(): void {
    this.api
      .getBankConnectionRuns(this.connection().id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (runs: SyncRun[]): void => {
          this.runs.set(runs);
          this.runsFailed.set(false);
        },
        error: (): void => this.runsFailed.set(true),
      });
  }

  protected runErrorKey(run: SyncRun): TranslationKey {
    const code: string | null = run.error_code;
    if (code === null) throw new Error(`sync run ${run.id} has no error code`);
    return isBankConnectionErrorCode(code)
      ? BANK_CONNECTION_ERROR_KEYS[code]
      : BANK_CONNECTION_FAILED_KEY;
  }

  // --- Remove ---------------------------------------------------------------------------------

  protected askRemove(): void {
    this.confirmingRemove.set(true);
    this.focusRemove();
  }

  protected cancelRemove(): void {
    this.confirmingRemove.set(false);
    this.removeFailure.set(null);
  }

  protected remove(): void {
    if (this.removing()) return;
    this.removing.set(true);
    this.removeFailure.set(null);
    this.api
      .deleteBankConnection(this.connection().id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (): void => this.onRemoved(),
        error: (cause: unknown): void => {
          this.removing.set(false);
          this.removeFailure.set(bankConnectionFailureOf(cause));
        },
      });
  }

  private onRemoved(): void {
    this.syncs.forget(this.connection().id);
    this.selection.connectionId.set(null);
    this.service.reload();
    this.finance.reload();
  }

  private focusRemove(): void {
    afterNextRender((): void => this.removeHeading().nativeElement.focus(), {
      injector: this.injector,
    });
  }
}
