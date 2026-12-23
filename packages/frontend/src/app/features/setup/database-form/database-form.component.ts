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
import type { UserDatabaseResponse, UserDatabaseTestResponse } from '@malva/shared/contracts/user';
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
  readonly response: UserDatabaseTestResponse;
}

/** Why the last test or save was refused. */
interface SaveFailure extends RequestFailure {
  readonly key: TranslationKey;
}

/**
 * The user's PostgreSQL database connection: host (from the operator's allowlist), port, name, user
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

  protected readonly loaded = signal<UserDatabaseResponse | null>(null);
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
      .getUserDatabase()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response: UserDatabaseResponse): void => {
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
    this.api.testUserDatabase(databaseRequestOf(this.draft())).subscribe({
      next: (result: UserDatabaseTestResponse): void => {
        this.testing.set(false);
        this.testResult.set({ response: result, traceId: null });
      },
      error: (failure: unknown): void => {
        this.testing.set(false);
        const testCode = userErrorOf(failure);
        if (
          testCode === 'host-not-allowed' ||
          testCode === 'demo-mode' ||
          testCode === 'local-mode'
        ) {
          this.saveError.set({
            key:
              testCode === 'demo-mode'
                ? 'database.error.demo'
                : testCode === 'local-mode'
                  ? 'database.error.local'
                  : 'database.error.host',
            traceId: traceIdOf(failure),
          });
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
    this.api.saveUserDatabase(databaseRequestOf(this.draft())).subscribe({
      next: (): void => {
        this.draft.update((draft: DatabaseDraft) => ({ ...draft, password: '' }));
        this.api.getUserDatabase().subscribe({
          next: (response: UserDatabaseResponse): void => this.loaded.set(response),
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
        const result: UserDatabaseTestResponse | null = testResultOf(failure);
        if (result !== null) {
          // The id is shown once, under the save error below the result.
          this.testResult.set({ response: result, traceId: null });
          this.saveError.set({ key: 'database.error.connection', traceId: traceIdOf(failure) });
          return;
        }
        const code = userErrorOf(failure);
        this.saveError.set({
          traceId: traceIdOf(failure),
          key:
            code === 'demo-mode'
              ? 'database.error.demo'
              : code === 'local-mode'
                ? 'database.error.local'
                : code === 'host-not-allowed'
                  ? 'database.error.host'
                  : code === 'busy'
                    ? 'database.error.busy'
                    : code === 'database-in-use'
                      ? 'database.error.inUse'
                      : code === 'schema-too-new'
                        ? 'database.error.schemaTooNew'
                        : 'database.error.failed',
        });
      },
    });
  }

  private describe(failure: unknown): string {
    return failure instanceof HttpErrorResponse ? `HTTP ${failure.status}` : String(failure);
  }
}
