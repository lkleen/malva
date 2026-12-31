import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  output,
  signal,
  type Signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type {
  DatabaseConnectionResponse,
  DatabaseConnectionTestResponse,
  UserError,
} from '@malva/shared/contracts/user';
import type { TranslationKey } from '../../../core/models/translation.model';
import { ApiService } from '../../../core/services/api.service';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import { testResultOf, userErrorOf } from '../../../core/utils/user-errors';
import {
  databaseProblems,
  databaseRequestOf,
  draftOfDatabase,
  isAllowedEntry,
  splitHostEntry,
  type DatabaseDraft,
  type DatabaseField,
  type DatabaseProblem,
} from './database-form.model';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { type RequestFailure, requestFailureOf, traceIdOf } from '../../../core/utils/trace-id';

/** What the connection test answered; `traceId` is set when the request itself failed. */
interface TestOutcome extends RequestFailure {
  readonly response: DatabaseConnectionTestResponse;
}

/** Why the last test or save was refused. */
interface SaveFailure extends RequestFailure {
  readonly key: TranslationKey;
}

/** What a refused test or save says, per error code. */
const ERROR_KEYS: Record<UserError['error'], TranslationKey> = {
  'access-required': 'database.error.role',
  'role-not-sufficient': 'database.error.role',
  'host-not-allowed': 'database.error.host',
  busy: 'database.error.busy',
  'schema-too-new': 'database.error.schemaTooNew',
  'demo-mode': 'database.error.demo',
  'local-mode': 'database.error.local',
  // Not answered by the database routes.
  'unknown-user': 'database.error.failed',
  'last-owner': 'database.error.failed',
  'database-not-configured': 'database.error.failed',
};

/** The codes that say why the test never ran; anything else is shown as its result. */
const TEST_REFUSALS: ReadonlySet<UserError['error']> = new Set<UserError['error']>([
  'access-required',
  'role-not-sufficient',
  'host-not-allowed',
  'demo-mode',
  'local-mode',
]);

/**
 * The installation's PostgreSQL database connection: host (from the operator's allowlist), port, name, user
 * and password, with a connection test. Used by the first-run setup and by Settings → Database.
 * An empty password keeps the stored one.
 */
@Component({
  selector: 'app-database-form',
  templateUrl: './database-form.component.html',
  styleUrl: './database-form.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TraceIdComponent],
})
export class DatabaseFormComponent {
  private readonly api = inject(ApiService);
  private readonly me = inject(MeService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly i18n = inject(TranslationService);

  /** Emits after the settings were stored. */
  readonly saved = output<void>();

  protected readonly loaded = signal<DatabaseConnectionResponse | null>(null);
  protected readonly loadError = signal<RequestFailure | null>(null);
  protected readonly draft = signal<DatabaseDraft>(draftOfDatabase(null));
  protected readonly showProblems = signal(false);
  protected readonly testing = signal(false);
  protected readonly testResult = signal<TestOutcome | null>(null);
  protected readonly saving = signal(false);
  protected readonly savedNotice = signal(false);
  protected readonly saveError = signal<SaveFailure | null>(null);

  protected readonly passwordSet: Signal<boolean> = computed(
    () => this.loaded()?.database?.passwordSet ?? false,
  );
  protected readonly allowedHosts: Signal<readonly string[]> = computed(
    () => this.loaded()?.allowedHosts ?? [],
  );
  protected readonly problems: Signal<readonly DatabaseProblem[]> = computed(() =>
    databaseProblems(this.draft(), this.passwordSet()),
  );

  constructor() {
    this.api
      .getDatabase()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response: DatabaseConnectionResponse): void => {
          this.loaded.set(response);
          this.draft.set(draftOfDatabase(response.database));
        },
        error: (failure: unknown): void => this.loadError.set(requestFailureOf(failure)),
      });
  }

  protected problem(field: DatabaseProblem): boolean {
    return this.showProblems() && this.problems().includes(field);
  }

  protected onText(field: DatabaseField, event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) throw new Error('Expected an input event');
    const value: string = event.target.value;
    this.draft.update((draft: DatabaseDraft): DatabaseDraft => {
      if (field === 'host' && isAllowedEntry(value, this.allowedHosts())) {
        // Picking a `host:port` entry from the list fills both fields.
        const entry = splitHostEntry(value);
        return { ...draft, host: entry.host, port: entry.port ?? draft.port };
      }
      return { ...draft, [field]: value };
    });
    this.testResult.set(null);
    this.savedNotice.set(false);
  }

  protected test(): void {
    this.showProblems.set(true);
    if (this.problems().length > 0 || this.testing()) return;
    this.testing.set(true);
    this.testResult.set(null);
    this.saveError.set(null);
    this.api.testDatabase(databaseRequestOf(this.draft())).subscribe({
      next: (result: DatabaseConnectionTestResponse): void => {
        this.testing.set(false);
        this.testResult.set({ response: result, traceId: null });
      },
      error: (failure: unknown): void => {
        this.testing.set(false);
        const code: UserError['error'] | null = userErrorOf(failure);
        if (code !== null && TEST_REFUSALS.has(code)) {
          this.saveError.set({ key: ERROR_KEYS[code], traceId: traceIdOf(failure) });
          return;
        }
        this.testResult.set({
          response: testResultOf(failure) ?? {
            ok: false,
            schema: null,
            error: this.describe(failure),
          },
          traceId: traceIdOf(failure),
        });
      },
    });
  }

  protected save(): void {
    this.showProblems.set(true);
    if (this.problems().length > 0 || this.saving()) return;
    this.saving.set(true);
    this.saveError.set(null);
    this.savedNotice.set(false);
    this.api.saveDatabase(databaseRequestOf(this.draft())).subscribe({
      next: (): void => {
        this.draft.update((draft: DatabaseDraft) => ({ ...draft, password: '' }));
        this.api.getDatabase().subscribe({
          next: (response: DatabaseConnectionResponse): void => this.loaded.set(response),
          error: (failure: unknown): void =>
            this.saveError.set({ key: 'database.error.refresh', traceId: traceIdOf(failure) }),
        });
        // The route guards and the banner read the user's state from here.
        this.me.refresh().subscribe({
          next: (): void => {
            this.saving.set(false);
            this.savedNotice.set(true);
            this.saved.emit();
          },
          error: (failure: unknown): void => {
            this.saving.set(false);
            this.saveError.set({ key: 'database.error.refresh', traceId: traceIdOf(failure) });
          },
        });
      },
      error: (failure: unknown): void => {
        this.saving.set(false);
        const result: DatabaseConnectionTestResponse | null = testResultOf(failure);
        if (result !== null) {
          // The id is shown once, under the save error below the result.
          this.testResult.set({ response: result, traceId: null });
          this.saveError.set({ key: 'database.error.connection', traceId: traceIdOf(failure) });
          return;
        }
        const code: UserError['error'] | null = userErrorOf(failure);
        this.saveError.set({
          traceId: traceIdOf(failure),
          key: code === null ? 'database.error.failed' : ERROR_KEYS[code],
        });
      },
    });
  }

  private describe(failure: unknown): string {
    return failure instanceof HttpErrorResponse ? `HTTP ${failure.status}` : String(failure);
  }
}
