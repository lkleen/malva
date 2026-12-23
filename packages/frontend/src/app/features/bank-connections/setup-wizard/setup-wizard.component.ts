import { DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type {
  BankAccountLinkRequest,
  BankAccountProposal,
  BankConnectionSetupCompleteResponse,
  BankConnectionSetupStartRequest,
  BankConnectionSetupState,
  BankDirectoryEntry,
  FirstSyncDepth,
  SyncInterval,
  TanAnswerRequest,
  TanChallenge,
  TanMethodOption,
} from '@malva/shared/contracts/bank-connections';
import {
  Observable,
  Subscription,
  catchError,
  debounceTime,
  distinctUntilChanged,
  map,
  of,
  switchMap,
  timer,
} from 'rxjs';
import type { TranslationKey } from '../../../core/models/translation.model';
import { ApiService } from '../../../core/services/api.service';
import { TranslationService } from '../../../core/services/translation.service';
import { accountLabel } from '../../../core/utils/account-label';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { APP_DIALOG_CLASS } from '../../../shared/dialog/dialog-classes';
import {
  AccountLinksComponent,
  defaultLinks,
  duplicateTargets,
  proposalName,
} from '../account-links/account-links.component';
import {
  bankConnectionFailureOf,
  bankConnectionFailureOfCode,
  type BankConnectionFailure,
} from '../bank-connection-errors';
import { INTERVALS, INTERVAL_LABEL_KEYS } from '../sync-intervals';
import { TanChallengeComponent } from '../tan-dialog/tan-challenge.component';

/** The `ariaLabelledBy` target of the dialog. */
export const SETUP_WIZARD_TITLE_ID = 'setup-wizard-title';

/** How often the setup is polled while the bank dialog runs or an app approval is awaited. */
export const SETUP_POLL_MS = 1500;
const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_MIN_LENGTH = 2;
const BANK_CODE_PATTERN = /^\d{8}$/;

export type WizardStep = 'bank' | 'login' | 'tan' | 'accounts' | 'sync';

export const WIZARD_STEPS: readonly WizardStep[] = ['bank', 'login', 'tan', 'accounts', 'sync'];

const STEP_LABEL_KEYS: Record<WizardStep, TranslationKey> = {
  bank: 'bankConnections.wizard.step.bank',
  login: 'bankConnections.wizard.step.login',
  tan: 'bankConnections.wizard.step.tan',
  accounts: 'bankConnections.wizard.step.accounts',
  sync: 'bankConnections.wizard.step.sync',
};

const STEP_TITLE_KEYS: Record<WizardStep, TranslationKey> = {
  bank: 'bankConnections.wizard.title.bank',
  login: 'bankConnections.wizard.title.login',
  tan: 'bankConnections.wizard.title.tan',
  accounts: 'bankConnections.wizard.title.accounts',
  sync: 'bankConnections.wizard.title.sync',
};

/** The wizard step a setup state belongs to; `failed` goes back to the login. */
export function stepOfState(state: BankConnectionSetupState): WizardStep {
  switch (state.step) {
    case 'connecting':
    case 'tan-method':
    case 'tan':
      return 'tan';
    case 'accounts':
      return 'accounts';
    case 'failed':
      return 'login';
  }
}

/** Whether the setup must be polled: the bank dialog runs, or an app approval is awaited. */
export function needsPolling(state: BankConnectionSetupState): boolean {
  return (
    state.step === 'connecting' || (state.step === 'tan' && state.challenge.kind === 'decoupled')
  );
}

/**
 * Adds a bank connection in five steps: find the bank, log in, confirm with a TAN, link the bank
 * accounts and choose the automatic sync. Every server answer is a `BankConnectionSetupState`; the
 * wizard shows the step it belongs to and polls while the bank dialog runs. Only one request runs
 * at a time: a user action cancels a pending poll, so an older answer never overwrites a newer
 * one. The PIN is cleared from its field as soon as it is sent. Closing the wizard before the end
 * cancels the setup session. Closes with the new connection's id.
 */
@Component({
  selector: 'app-setup-wizard',
  templateUrl: './setup-wizard.component.html',
  styleUrl: './setup-wizard.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: APP_DIALOG_CLASS },
  imports: [AccountLinksComponent, TanChallengeComponent, TraceIdComponent],
})
export class SetupWizardComponent {
  protected readonly i18n = inject(TranslationService);
  private readonly api = inject(ApiService);
  private readonly dialogRef: DialogRef<number, SetupWizardComponent> =
    inject<DialogRef<number, SetupWizardComponent>>(DialogRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('stepHeading');

  protected readonly titleId: string = SETUP_WIZARD_TITLE_ID;
  protected readonly steps: readonly WizardStep[] = WIZARD_STEPS;
  protected readonly stepLabelKeys: Record<WizardStep, TranslationKey> = STEP_LABEL_KEYS;
  protected readonly stepTitleKeys: Record<WizardStep, TranslationKey> = STEP_TITLE_KEYS;
  protected readonly intervals: readonly SyncInterval[] = INTERVALS;
  protected readonly intervalLabelKeys: Record<SyncInterval, TranslationKey> = INTERVAL_LABEL_KEYS;

  protected readonly step = signal<WizardStep>('bank');
  protected readonly stepIndex = computed<number>(() => WIZARD_STEPS.indexOf(this.step()));
  /** A user request is in flight; the actions are disabled. Polls do not count. */
  protected readonly busy = signal<boolean>(false);
  protected readonly failure = signal<BankConnectionFailure | null>(null);
  private pending: Subscription | null = null;
  /** A setup session exists on the server that closing the wizard has to cancel. */
  private sessionOpen = false;

  // Step 1: bank
  protected readonly query = signal<string>('');
  protected readonly results = signal<readonly BankDirectoryEntry[]>([]);
  protected readonly searchFailed = signal<boolean>(false);
  protected readonly searched = signal<boolean>(false);
  protected readonly bank = signal<BankDirectoryEntry | null>(null);
  protected readonly manual = signal<boolean>(false);
  protected readonly manualName = signal<string>('');
  protected readonly manualCode = signal<string>('');
  protected readonly serverUrl = signal<string>('');

  // Step 2: login
  protected readonly loginName = signal<string>('');
  protected readonly customerId = signal<string>('');
  protected readonly pin = signal<string>('');

  // Step 3: TAN
  protected readonly state = signal<BankConnectionSetupState | null>(null);
  protected readonly tanMethodId = signal<string | null>(null);
  protected readonly tanMedium = signal<string | null>(null);
  /** The method the user picked, for the summary. */
  protected readonly chosenMethod = signal<TanMethodOption | null>(null);

  // Step 4: accounts
  protected readonly accounts = signal<readonly AccountRow[]>([]);
  protected readonly proposals = signal<readonly BankAccountProposal[]>([]);
  protected readonly links = signal<readonly BankAccountLinkRequest[]>([]);

  // Step 5: sync
  protected readonly interval = signal<SyncInterval>('daily');
  private readonly storePinChoice = signal<boolean>(true);
  protected readonly firstSync = signal<FirstSyncDepth>('all');

  protected readonly bankName = computed<string>(() =>
    this.manual() ? this.manualName().trim() : (this.bank()?.name ?? ''),
  );
  protected readonly bankCode = computed<string>(() =>
    this.manual() ? this.manualCode().trim() : (this.bank()?.bank_code ?? ''),
  );
  protected readonly urlInvalid = computed<boolean>(
    () => this.serverUrl().trim() !== '' && !this.serverUrl().trim().startsWith('https://'),
  );
  protected readonly bankReady = computed<boolean>(
    () =>
      this.bankName() !== '' &&
      BANK_CODE_PATTERN.test(this.bankCode()) &&
      this.serverUrl().trim().startsWith('https://'),
  );
  protected readonly loginReady = computed<boolean>(
    () => this.loginName().trim() !== '' && this.pin() !== '' && !this.busy(),
  );

  protected readonly tanMethods = computed<readonly TanMethodOption[]>(() => {
    const state: BankConnectionSetupState | null = this.state();
    return state?.step === 'tan-method' ? state.tan_methods : [];
  });
  protected readonly selectedMethod = computed<TanMethodOption | null>(
    () =>
      this.tanMethods().find((m: TanMethodOption): boolean => m.id === this.tanMethodId()) ?? null,
  );
  protected readonly methodReady = computed<boolean>(() => {
    const method: TanMethodOption | null = this.selectedMethod();
    if (method === null || !method.supported || this.busy()) return false;
    return !method.media_required || this.tanMedium() !== null;
  });
  protected readonly challenge = computed<TanChallenge | null>(() => {
    const state: BankConnectionSetupState | null = this.state();
    return state?.step === 'tan' ? state.challenge : null;
  });

  /** The Malva accounts a bank account may be linked to: those without a connection. */
  protected readonly linkableAccounts = computed<readonly AccountRow[]>(() =>
    this.accounts().filter((account: AccountRow): boolean => account.bank_connection_id === null),
  );
  protected readonly linksValid = computed<boolean>(
    () =>
      duplicateTargets(this.links()).size === 0 &&
      this.links().some((link: BankAccountLinkRequest): boolean => link.target.kind !== 'skip'),
  );
  /** Automatic sync needs the PIN, so it is stored for any interval but `off`. */
  protected readonly storePin = computed<boolean>(
    () => this.interval() !== 'off' || this.storePinChoice(),
  );
  protected readonly linkSummary = computed<readonly string[]>(() =>
    this.links().map((link: BankAccountLinkRequest): string => this.describeLink(link)),
  );

  constructor() {
    this.api
      .getAccounts()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (accounts: AccountRow[]): void => this.accounts.set(accounts),
        error: (cause: unknown): void => this.failure.set(bankConnectionFailureOf(cause)),
      });
    toObservable(this.query)
      .pipe(
        debounceTime(SEARCH_DEBOUNCE_MS),
        map((query: string): string => query.trim()),
        distinctUntilChanged(),
        switchMap((query: string): Observable<readonly BankDirectoryEntry[] | null> => {
          if (query.length < SEARCH_MIN_LENGTH) return of([]);
          return this.api.searchBanks(query).pipe(
            // Shown as a message next to the field; `null` marks the failure.
            catchError((): Observable<null> => of(null)),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((results: readonly BankDirectoryEntry[] | null): void => {
        this.searchFailed.set(results === null);
        this.results.set(results ?? []);
        this.searched.set(this.query().trim().length >= SEARCH_MIN_LENGTH);
      });
    effect((): void => {
      this.step();
      untracked((): void => {
        afterNextRender((): void => this.heading().nativeElement.focus(), {
          injector: this.injector,
        });
      });
    });
    this.destroyRef.onDestroy((): void => {
      this.pending?.unsubscribe();
      if (!this.sessionOpen) return;
      // Top level of a fire-and-forget: an abandoned session also expires on the server.
      this.api.cancelBankSetup().subscribe({ error: (): void => undefined });
    });
  }

  protected valueOf(event: Event): string {
    const target: EventTarget | null = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) {
      throw new Error('expected a form control event');
    }
    return target.value;
  }

  protected checkedOf(event: Event): boolean {
    const target: EventTarget | null = event.target;
    if (!(target instanceof HTMLInputElement)) throw new Error('expected a checkbox event');
    return target.checked;
  }

  // --- Step 1 ---------------------------------------------------------------------------------

  protected chooseBank(entry: BankDirectoryEntry): void {
    this.bank.set(entry);
    this.serverUrl.set(entry.server_url ?? '');
  }

  protected toggleManual(): void {
    this.manual.update((manual: boolean): boolean => !manual);
    if (this.manual()) {
      const bank: BankDirectoryEntry | null = this.bank();
      this.manualName.set(bank?.name ?? '');
      this.manualCode.set(bank?.bank_code ?? '');
    }
  }

  protected toLogin(event: Event): void {
    event.preventDefault();
    if (!this.bankReady()) return;
    this.failure.set(null);
    this.step.set('login');
  }

  // --- Step 2 ---------------------------------------------------------------------------------

  protected login(event: Event): void {
    event.preventDefault();
    if (!this.loginReady()) return;
    const customerId: string = this.customerId().trim();
    const request: BankConnectionSetupStartRequest = {
      bank_code: this.bankCode(),
      bank_name: this.bankName(),
      server_url: this.serverUrl().trim(),
      login_name: this.loginName().trim(),
      customer_id: customerId === '' ? null : customerId,
      pin: this.pin(),
    };
    // The PIN goes to the server once; the form forgets it right away.
    this.pin.set('');
    this.sessionOpen = true;
    this.send(this.api.startBankSetup(request));
  }

  // --- Step 3 ---------------------------------------------------------------------------------

  protected chooseMethod(method: TanMethodOption): void {
    this.tanMethodId.set(method.id);
    this.tanMedium.set(method.media_required ? (method.media[0] ?? null) : null);
  }

  protected submitMethod(event: Event): void {
    event.preventDefault();
    const method: TanMethodOption | null = this.selectedMethod();
    if (method === null || !this.methodReady()) return;
    this.chosenMethod.set(method);
    this.send(
      this.api.chooseBankSetupTanMethod({ tan_method: method.id, tan_medium: this.tanMedium() }),
    );
  }

  protected answerTan(request: TanAnswerRequest): void {
    if (this.busy()) return;
    this.send(this.api.answerBankSetupTan(request));
  }

  /** Back from the TAN step: the session is cancelled and the login starts over. */
  protected backToLogin(): void {
    this.pending?.unsubscribe();
    this.cancelSession();
    this.state.set(null);
    this.failure.set(null);
    this.step.set('login');
  }

  // --- Step 4 and 5 ---------------------------------------------------------------------------

  protected toSync(): void {
    if (!this.linksValid()) return;
    this.step.set('sync');
  }

  protected setStorePin(event: Event): void {
    this.storePinChoice.set(this.checkedOf(event));
  }

  protected setFirstSync(event: Event): void {
    const value: string = this.valueOf(event);
    if (value !== 'all' && value !== 'since-last-transaction') {
      throw new Error(`unknown first-sync depth "${value}"`);
    }
    this.firstSync.set(value);
  }

  protected complete(): void {
    if (this.busy() || !this.linksValid()) return;
    this.busy.set(true);
    this.failure.set(null);
    this.pending = this.api
      .completeBankSetup({
        links: this.links(),
        sync_interval: this.interval(),
        store_pin: this.storePin(),
        first_sync: this.firstSync(),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response: BankConnectionSetupCompleteResponse): void => {
          this.sessionOpen = false;
          this.busy.set(false);
          this.dialogRef.close(response.connection_id);
        },
        error: (cause: unknown): void => {
          this.busy.set(false);
          const failure: BankConnectionFailure = bankConnectionFailureOf(cause);
          if (failure.code === 'no-setup') this.sessionOpen = false;
          this.failure.set(failure);
        },
      });
  }

  protected cancel(): void {
    this.dialogRef.close();
  }

  protected methodLabel(method: TanMethodOption): string {
    return method.supported
      ? method.name
      : this.i18n.t('bankConnections.tanMethod.unsupported', { method: method.name });
  }

  // --- Server state ---------------------------------------------------------------------------

  /** Sends a user request; cancels a pending poll so its older answer cannot land afterwards. */
  private send(request: Observable<BankConnectionSetupState>): void {
    this.pending?.unsubscribe();
    this.busy.set(true);
    this.failure.set(null);
    this.pending = request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (state: BankConnectionSetupState): void => {
        this.busy.set(false);
        this.apply(state);
      },
      error: (cause: unknown): void => {
        this.busy.set(false);
        this.fail(bankConnectionFailureOf(cause));
      },
    });
  }

  private poll(): void {
    this.pending = timer(SETUP_POLL_MS)
      .pipe(
        switchMap((): Observable<BankConnectionSetupState> => this.api.getBankSetup()),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (state: BankConnectionSetupState): void => this.apply(state),
        error: (cause: unknown): void => this.fail(bankConnectionFailureOf(cause)),
      });
  }

  private apply(state: BankConnectionSetupState): void {
    this.state.set(state);
    if (state.step === 'failed') {
      this.fail(bankConnectionFailureOfCode(state.error, state.trace_id));
      return;
    }
    if (state.step === 'tan-method' && this.tanMethodId() === null) {
      const first: TanMethodOption | undefined = state.tan_methods.find(
        (method: TanMethodOption): boolean => method.supported,
      );
      if (first !== undefined) this.chooseMethod(first);
    }
    if (state.step === 'accounts' && this.step() !== 'accounts') {
      this.proposals.set(state.accounts);
      this.links.set(defaultLinks(state.accounts));
    }
    this.step.set(stepOfState(state));
    if (needsPolling(state)) this.poll();
  }

  /**
   * A failed request or setup. A failed setup (wrong PIN or user ID, unsupported TAN method, the
   * bank refused) or an expired session goes back to the login, where it starts over; any other
   * failure stays on the current step.
   */
  private fail(failure: BankConnectionFailure): void {
    this.failure.set(failure);
    const ended: boolean = failure.code === 'no-setup' || this.state()?.step === 'failed';
    if (!ended) return;
    this.sessionOpen = false;
    this.state.set(null);
    this.tanMethodId.set(null);
    this.step.set('login');
  }

  private cancelSession(): void {
    if (!this.sessionOpen) return;
    this.sessionOpen = false;
    // Top level of a fire-and-forget: an abandoned session also expires on the server.
    this.api.cancelBankSetup().subscribe({ error: (): void => undefined });
  }

  private describeLink(link: BankAccountLinkRequest): string {
    const proposal: BankAccountProposal | undefined = this.proposals().find(
      (p: BankAccountProposal): boolean => p.key === link.key,
    );
    if (proposal === undefined) throw new Error(`bank account ${link.key} is not listed`);
    const name: string = proposalName(proposal);
    switch (link.target.kind) {
      case 'skip':
        return this.i18n.t('bankConnections.summary.linkSkip', { account: name });
      case 'new':
        return this.i18n.t('bankConnections.summary.linkNew', { account: name });
      case 'existing': {
        const id: number = link.target.account_id;
        const account: AccountRow | undefined = this.accounts().find(
          (a: AccountRow): boolean => a.id === id,
        );
        if (account === undefined) throw new Error(`account ${id} is not loaded`);
        return this.i18n.t('bankConnections.summary.linkExisting', {
          account: name,
          target: accountLabel(account),
        });
      }
    }
  }
}
