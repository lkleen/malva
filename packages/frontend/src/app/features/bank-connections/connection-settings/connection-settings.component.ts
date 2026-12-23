import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type {
  BankAccountLinkRequest,
  BankAccountProposal,
  BankConnection,
  BankConnectionSettings,
  SyncInterval,
  SyncRun,
  SyncRunStatus,
  TanMethodOption,
} from '@malva/shared/contracts/bank-connections';
import type { TranslationKey } from '../../../core/models/translation.model';
import { ApiService } from '../../../core/services/api.service';
import { LocaleService } from '../../../core/services/locale.service';
import { TranslationService } from '../../../core/services/translation.service';
import { accountLabel } from '../../../core/utils/account-label';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { APP_DIALOG_CLASS } from '../../../shared/dialog/dialog-classes';
import {
  AccountLinksComponent,
  defaultLinks,
  duplicateTargets,
} from '../account-links/account-links.component';
import {
  BANK_CONNECTION_ERROR_KEYS,
  BANK_CONNECTION_FAILED_KEY,
  bankConnectionFailureOf,
  isBankConnectionErrorCode,
  type BankConnectionFailure,
} from '../bank-connection-errors';
import { BankConnectionsService } from '../bank-connections.service';
import { INTERVALS, INTERVAL_LABEL_KEYS } from '../sync-intervals';

/** The `ariaLabelledBy` target of the dialog. */
export const CONNECTION_SETTINGS_TITLE_ID = 'connection-settings-title';
/** The removal confirmation's heading; the opener focuses it for the ⋮ menu's "Remove". */
export const CONNECTION_SETTINGS_REMOVE_ID = 'connection-settings-remove-title';

export interface ConnectionSettingsData {
  readonly connection: BankConnection;
  /** Open at the removal confirmation (the ⋮ menu's "Remove"). */
  readonly confirmRemove: boolean;
}

const RUN_STATUS_KEYS: Record<SyncRunStatus, TranslationKey> = {
  ok: 'bankConnections.runs.status.ok',
  failed: 'bankConnections.runs.status.failed',
  'tan-required': 'bankConnections.runs.status.tanRequired',
};

type PinMessage = 'bankConnections.pin.saved' | 'bankConnections.pin.forgotten';

function settingsOf(connection: BankConnection): BankConnectionSettings {
  return {
    sync_interval: connection.sync_interval,
    tan_method: connection.tan_method,
    tan_medium: connection.tan_medium,
  };
}

/**
 * The settings of one bank connection: the login (read only), the stored PIN (change, forget),
 * the TAN method and the automatic sync (saved together with `{expected, next}`), the linked
 * accounts (edited with the wizard's account list), the recent syncs and removing it. Every part
 * saves on its own; closing the dialog lets the page reload what changed.
 */
@Component({
  selector: 'app-connection-settings',
  templateUrl: './connection-settings.component.html',
  styleUrl: './connection-settings.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: APP_DIALOG_CLASS },
  imports: [AccountLinksComponent, DatePipe, TraceIdComponent],
})
export class ConnectionSettingsComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  private readonly data: ConnectionSettingsData = inject<ConnectionSettingsData>(DIALOG_DATA);
  private readonly dialogRef: DialogRef<void, ConnectionSettingsComponent> =
    inject<DialogRef<void, ConnectionSettingsComponent>>(DialogRef);
  private readonly api = inject(ApiService);
  private readonly service = inject(BankConnectionsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly removeHeading = viewChild<ElementRef<HTMLElement>>('removeHeading');

  protected readonly titleId: string = CONNECTION_SETTINGS_TITLE_ID;
  protected readonly removeId: string = CONNECTION_SETTINGS_REMOVE_ID;
  protected readonly intervals: readonly SyncInterval[] = INTERVALS;
  protected readonly intervalLabelKeys: Record<SyncInterval, TranslationKey> = INTERVAL_LABEL_KEYS;
  protected readonly runStatusKeys: Record<SyncRunStatus, TranslationKey> = RUN_STATUS_KEYS;
  protected readonly accountLabel: typeof accountLabel = accountLabel;

  protected readonly connection = signal<BankConnection>(this.data.connection);

  // TAN method and interval
  protected readonly tanMethods = signal<readonly TanMethodOption[] | null>(null);
  protected readonly interval = signal<SyncInterval>(this.data.connection.sync_interval);
  protected readonly tanMethod = signal<string>(this.data.connection.tan_method);
  protected readonly tanMedium = signal<string | null>(this.data.connection.tan_medium);
  protected readonly saving = signal<boolean>(false);
  protected readonly saved = signal<boolean>(false);
  protected readonly settingsFailure = signal<BankConnectionFailure | null>(null);
  protected readonly selectedMethod = computed<TanMethodOption | null>(
    () =>
      this.tanMethods()?.find((m: TanMethodOption): boolean => m.id === this.tanMethod()) ?? null,
  );
  /** The current method's name, or its code until the methods are loaded. */
  protected readonly methodName = computed<string>(
    () => this.selectedMethod()?.name ?? this.connection().tan_method,
  );
  private readonly next = computed<BankConnectionSettings>(() => ({
    sync_interval: this.interval(),
    tan_method: this.tanMethod(),
    tan_medium: this.tanMedium(),
  }));
  protected readonly changed = computed<boolean>(() => {
    const stored: BankConnectionSettings = settingsOf(this.connection());
    const next: BankConnectionSettings = this.next();
    return (
      stored.sync_interval !== next.sync_interval ||
      stored.tan_method !== next.tan_method ||
      stored.tan_medium !== next.tan_medium
    );
  });
  protected readonly canSave = computed<boolean>(
    () =>
      this.changed() &&
      !this.saving() &&
      (this.interval() === 'off' || this.connection().has_pin) &&
      this.settingsFailure()?.code !== 'conflict',
  );

  // PIN
  protected readonly editingPin = signal<boolean>(false);
  protected readonly pin = signal<string>('');
  protected readonly pinBusy = signal<boolean>(false);
  protected readonly pinFailure = signal<BankConnectionFailure | null>(null);
  protected readonly pinMessage = signal<PinMessage | null>(null);

  // Linked accounts
  protected readonly accounts = signal<readonly AccountRow[] | null>(null);
  protected readonly linked = computed<readonly AccountRow[]>(
    () =>
      this.accounts()?.filter(
        (account: AccountRow): boolean => account.bank_connection_id === this.connection().id,
      ) ?? [],
  );
  /** The accounts a bank account may be linked to: this connection's and the unlinked ones. */
  protected readonly linkable = computed<readonly AccountRow[]>(
    () =>
      this.accounts()?.filter(
        (account: AccountRow): boolean =>
          account.bank_connection_id === null ||
          account.bank_connection_id === this.connection().id,
      ) ?? [],
  );
  protected readonly proposals = signal<readonly BankAccountProposal[] | null>(null);
  protected readonly links = signal<readonly BankAccountLinkRequest[]>([]);
  protected readonly linksBusy = signal<boolean>(false);
  protected readonly linksFailure = signal<BankConnectionFailure | null>(null);
  protected readonly linksValid = computed<boolean>(
    () => duplicateTargets(this.links()).size === 0,
  );

  // Recent syncs
  protected readonly runs = signal<readonly SyncRun[] | null>(null);
  protected readonly runsFailed = signal<boolean>(false);

  // Remove
  protected readonly confirmingRemove = signal<boolean>(this.data.confirmRemove);
  protected readonly removing = signal<boolean>(false);
  protected readonly removeFailure = signal<BankConnectionFailure | null>(null);

  constructor() {
    const id: number = this.data.connection.id;
    this.api
      .getBankConnectionTanMethods(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (methods: TanMethodOption[]): void => this.tanMethods.set(methods),
        error: (cause: unknown): void => this.settingsFailure.set(bankConnectionFailureOf(cause)),
      });
    this.loadAccounts();
    this.api
      .getBankConnectionRuns(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (runs: SyncRun[]): void => this.runs.set(runs),
        error: (): void => this.runsFailed.set(true),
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
    this.tanMethod.set(method.id);
    this.tanMedium.set(method.media_required ? (method.media[0] ?? null) : null);
  }

  protected chooseInterval(interval: SyncInterval): void {
    this.interval.set(interval);
    this.saved.set(false);
  }

  protected save(): void {
    if (!this.canSave()) return;
    const expected: BankConnectionSettings = settingsOf(this.connection());
    const next: BankConnectionSettings = this.next();
    this.saving.set(true);
    this.saved.set(false);
    this.settingsFailure.set(null);
    this.api
      .updateBankConnectionSettings(this.connection().id, { expected, next })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (stored: BankConnection): void => {
          this.saving.set(false);
          this.saved.set(true);
          this.connection.set(stored);
          this.interval.set(stored.sync_interval);
          this.tanMethod.set(stored.tan_method);
          this.tanMedium.set(stored.tan_medium);
        },
        error: (cause: unknown): void => {
          this.saving.set(false);
          const failure: BankConnectionFailure = bankConnectionFailureOf(cause);
          this.settingsFailure.set(failure);
          if (failure.code === 'conflict') this.reloadConnection();
        },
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
          this.connection.update((c: BankConnection): BankConnection => ({ ...c, has_pin: true }));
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
          // The backend turns automatic sync off with the PIN.
          this.connection.update((c: BankConnection): BankConnection => ({
            ...c,
            has_pin: false,
            sync_interval: 'off',
          }));
          this.interval.set('off');
        },
        error: (cause: unknown): void => {
          this.pinBusy.set(false);
          this.pinFailure.set(bankConnectionFailureOf(cause));
        },
      });
  }

  // --- Linked accounts ------------------------------------------------------------------------

  protected editLinks(): void {
    this.linksBusy.set(true);
    this.linksFailure.set(null);
    this.api
      .getBankConnectionAccounts(this.connection().id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (proposals: BankAccountProposal[]): void => {
          this.linksBusy.set(false);
          this.proposals.set(proposals);
          this.links.set(defaultLinks(proposals));
        },
        error: (cause: unknown): void => {
          this.linksBusy.set(false);
          this.linksFailure.set(bankConnectionFailureOf(cause));
        },
      });
  }

  protected cancelLinks(): void {
    this.proposals.set(null);
    this.linksFailure.set(null);
  }

  protected saveLinks(): void {
    if (this.linksBusy() || !this.linksValid()) return;
    this.linksBusy.set(true);
    this.linksFailure.set(null);
    this.api
      .updateBankConnectionAccounts(this.connection().id, { links: this.links() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (): void => {
          this.linksBusy.set(false);
          this.proposals.set(null);
          this.loadAccounts();
        },
        error: (cause: unknown): void => {
          this.linksBusy.set(false);
          this.linksFailure.set(bankConnectionFailureOf(cause));
        },
      });
  }

  // --- Recent syncs ---------------------------------------------------------------------------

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
        next: (): void => this.dialogRef.close(),
        error: (cause: unknown): void => {
          this.removing.set(false);
          this.removeFailure.set(bankConnectionFailureOf(cause));
        },
      });
  }

  protected close(): void {
    this.dialogRef.close();
  }

  private loadAccounts(): void {
    this.api
      .getAccounts()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (accounts: AccountRow[]): void => this.accounts.set(accounts),
        error: (cause: unknown): void => this.linksFailure.set(bankConnectionFailureOf(cause)),
      });
  }

  /** After a `409`: show the stored settings again, so the user decides on the current state. */
  private reloadConnection(): void {
    this.service
      .refresh()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (): void => {
          const current: BankConnection = this.service.connection(this.connection().id);
          this.connection.set(current);
          this.interval.set(current.sync_interval);
          this.tanMethod.set(current.tan_method);
          this.tanMedium.set(current.tan_medium);
          this.settingsFailure.set({
            code: null,
            key: 'bankConnections.settings.conflictReloaded',
            traceId: null,
          });
        },
        error: (cause: unknown): void => this.settingsFailure.set(bankConnectionFailureOf(cause)),
      });
  }

  private focusRemove(): void {
    afterNextRender((): void => this.removeHeading()?.nativeElement.focus(), {
      injector: this.injector,
    });
  }
}
