import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  output,
  signal,
  type Signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type {
  HibiscusContents,
  HibiscusImportResult,
  HibiscusTestResponse,
  ImportStatus,
} from '@malva/shared/contracts/import';
import type { DatabaseConnectionResponse } from '@malva/shared/contracts/user';
import { ApiService } from '../../../core/services/api.service';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import { isAllowedEntry, splitHostEntry } from '../../setup/database-form/database-form.model';
import {
  emptyHibiscusDraft,
  hibiscusProblems,
  hibiscusSourceOf,
  importFailureOf,
  type HibiscusDraft,
  type HibiscusField,
  type HibiscusProblem,
  type ImportFailure,
} from './hibiscus-import.model';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { type RequestFailure, requestFailureOf } from '../../../core/utils/trace-id';

/**
 * Imports an existing Hibiscus database (MariaDB/MySQL) into the empty Malva database:
 * connection form, test with counts, import, summary. Used by the first-run setup and by
 * Settings → Import. `done` fires from the summary's button; `skipped` from "Start empty" (shown
 * only when `skippable`).
 */
@Component({
  selector: 'app-hibiscus-import',
  templateUrl: './hibiscus-import.component.html',
  styleUrl: './hibiscus-import.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TraceIdComponent],
})
export class HibiscusImportComponent {
  private readonly api = inject(ApiService);
  private readonly me = inject(MeService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly i18n = inject(TranslationService);

  /** Offers "Start empty" (first-run setup). */
  readonly skippable = input(false);
  /** After a successful import, when the user leaves the summary. */
  readonly done = output<void>();
  /** The user chose to start with an empty database. */
  readonly skipped = output<void>();

  protected readonly local: boolean = this.me.isLocal();
  protected readonly status = signal<ImportStatus | null>(null);
  protected readonly allowedHosts = signal<readonly string[]>([]);
  protected readonly hostsLoaded = signal(this.local);
  protected readonly loadError = signal<RequestFailure | null>(null);
  protected readonly draft = signal<HibiscusDraft>(emptyHibiscusDraft(this.local));
  protected readonly showProblems = signal(false);
  protected readonly testing = signal(false);
  protected readonly testResult = signal<HibiscusTestResponse | null>(null);
  protected readonly importing = signal(false);
  protected readonly result = signal<HibiscusImportResult | null>(null);
  protected readonly failure = signal<ImportFailure | null>(null);

  /** Bumped on every edit so an answer to an outdated test is dropped. */
  private editVersion = 0;

  protected readonly available: Signal<boolean> = computed(() => this.status()?.available === true);
  protected readonly problems: Signal<readonly HibiscusProblem[]> = computed(() =>
    hibiscusProblems(this.draft()),
  );
  protected readonly contents: Signal<HibiscusContents | null> = computed(() => {
    const test: HibiscusTestResponse | null = this.testResult();
    return test?.ok === true ? test.contents : null;
  });
  protected readonly extras: Signal<boolean> = computed(() => {
    const contents: HibiscusContents | null = this.contents();
    return contents !== null && (contents.taxSections || contents.taxTags || contents.settings);
  });
  protected readonly canImport: Signal<boolean> = computed(
    () => this.available() && this.contents() !== null && !this.importing() && !this.testing(),
  );
  protected readonly summaryExtras: Signal<boolean> = computed(() => {
    const result: HibiscusImportResult | null = this.result();
    return result !== null && (result.taxSections > 0 || result.taxTags > 0 || result.settings > 0);
  });

  constructor() {
    this.api
      .getImportStatus()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (status: ImportStatus): void => this.status.set(status),
        error: (failure: unknown): void => this.loadError.set(requestFailureOf(failure)),
      });
    if (!this.local) {
      // The allowed hosts come with the database settings (the operator's `ALLOWED_DB_HOSTS`).
      this.api
        .getDatabase()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (response: DatabaseConnectionResponse): void => {
            this.allowedHosts.set(response.allowedHosts);
            this.hostsLoaded.set(true);
          },
          error: (failure: unknown): void => this.loadError.set(requestFailureOf(failure)),
        });
    }
  }

  protected problem(field: HibiscusProblem): boolean {
    return this.showProblems() && this.problems().includes(field);
  }

  protected onText(field: HibiscusField, event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) throw new Error('Expected an input event');
    const value: string = event.target.value;
    this.draft.update((draft: HibiscusDraft): HibiscusDraft => {
      if (field === 'host' && isAllowedEntry(value, this.allowedHosts())) {
        // Picking a `host:port` entry from the list fills both fields.
        const entry = splitHostEntry(value);
        return { ...draft, host: entry.host, port: entry.port ?? draft.port };
      }
      return { ...draft, [field]: value };
    });
    // The test belongs to the values it ran with.
    this.editVersion += 1;
    this.testResult.set(null);
    this.failure.set(null);
  }

  protected test(): void {
    this.showProblems.set(true);
    if (!this.available() || this.problems().length > 0 || this.testing() || this.importing()) {
      return;
    }
    const version: number = this.editVersion;
    this.testing.set(true);
    this.testResult.set(null);
    this.failure.set(null);
    this.api.testHibiscusImport(hibiscusSourceOf(this.draft())).subscribe({
      next: (response: HibiscusTestResponse): void => {
        this.testing.set(false);
        if (version === this.editVersion) this.testResult.set(response);
      },
      error: (error: unknown): void => {
        this.testing.set(false);
        if (version === this.editVersion) this.failure.set(importFailureOf(error));
      },
    });
  }

  protected runImport(): void {
    this.showProblems.set(true);
    if (!this.canImport() || this.problems().length > 0) return;
    this.importing.set(true);
    this.failure.set(null);
    this.api.importHibiscus(hibiscusSourceOf(this.draft())).subscribe({
      next: (response: HibiscusImportResult): void => {
        this.importing.set(false);
        this.result.set(response);
        // The database is no longer empty; the password must not linger.
        this.status.set({ available: false, reason: 'not-empty' });
        this.draft.update((draft: HibiscusDraft): HibiscusDraft => ({ ...draft, password: '' }));
      },
      error: (error: unknown): void => {
        this.importing.set(false);
        const shown: ImportFailure = importFailureOf(error);
        this.failure.set(shown);
        if (shown.key === 'import.error.notEmpty') {
          this.status.set({ available: false, reason: 'not-empty' });
        } else if (shown.key === 'import.error.demo') {
          this.status.set({ available: false, reason: 'demo-mode' });
        }
      },
    });
  }
}
