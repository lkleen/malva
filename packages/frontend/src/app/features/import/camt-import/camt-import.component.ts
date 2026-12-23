import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
  type Signal,
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type {
  StatementFile,
  StatementImportRequest,
  StatementImportResult,
  StatementPreviewResponse,
  StatementSummary,
} from '@malva/shared/contracts/statements';
import { ApiService } from '../../../core/services/api.service';
import { LocaleService } from '../../../core/services/locale.service';
import { TranslationService } from '../../../core/services/translation.service';
import { accountLabel } from '../../../core/utils/account-label';
import { CAMT_MAX_FILES, camtFailureOf, type CamtFailure } from './camt-import.model';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';

/**
 * Imports CAMT bank statements (camt.052/053 XML from online banking) into the existing database:
 * choose files, automatic preview, import, summary. Already stored bookings are skipped.
 */
@Component({
  selector: 'app-camt-import',
  templateUrl: './camt-import.component.html',
  styleUrl: './camt-import.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, DecimalPipe, TraceIdComponent],
})
export class CamtImportComponent {
  private readonly api = inject(ApiService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;

  protected readonly maxFiles: number = CAMT_MAX_FILES;
  protected readonly dragging = signal(false);
  protected readonly accounts = signal<readonly AccountRow[]>([]);
  protected readonly tooMany = signal(false);
  protected readonly reading = signal(false);
  protected readonly previewing = signal(false);
  protected readonly importing = signal(false);
  protected readonly request = signal<StatementImportRequest | null>(null);
  protected readonly preview = signal<readonly StatementSummary[] | null>(null);
  protected readonly result = signal<StatementImportResult | null>(null);
  protected readonly failure = signal<CamtFailure | null>(null);

  /** Bumped on every file choice and reset so an answer to an outdated request is dropped. */
  private editVersion = 0;

  protected readonly busy: Signal<boolean> = computed(
    () => this.reading() || this.previewing() || this.importing(),
  );
  protected readonly canImport: Signal<boolean> = computed(() => {
    const statements: readonly StatementSummary[] | null = this.preview();
    return (
      statements !== null &&
      this.request() !== null &&
      this.result() === null &&
      !this.busy() &&
      statements.some(
        (statement: StatementSummary): boolean => statement.new > 0 || statement.pending > 0,
      )
    );
  });
  /** The statements to show: the import's own answer once imported, else the preview. */
  protected readonly shown: Signal<readonly StatementSummary[] | null> = computed(
    () => this.result()?.statements ?? this.preview(),
  );

  protected readonly importedNew: Signal<number> = computed(() =>
    (this.result()?.statements ?? []).reduce(
      (sum: number, statement: StatementSummary): number => sum + statement.new,
      0,
    ),
  );

  constructor() {
    this.api
      .getAccounts()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (accounts: AccountRow[]): void => this.accounts.set(accounts),
        // Without the list every statement is shown as targeting a new account; fail loudly instead.
        error: (error: unknown): void => this.failure.set(camtFailureOf(error)),
      });
  }

  /** The label of the account a statement goes to; `null` when a new one is created. */
  protected targetOf(statement: StatementSummary): string | null {
    if (statement.account.kind === 'create') return null;
    const id: number = statement.account.id;
    const account: AccountRow | undefined = this.accounts().find(
      (candidate: AccountRow): boolean => candidate.id === id,
    );
    if (account === undefined) return `#${id}`;
    return account.iban === null || account.iban === ''
      ? accountLabel(account)
      : `${accountLabel(account)} (${account.iban})`;
  }

  protected onInput(event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) throw new Error('Expected an input event');
    const files: File[] = Array.from(event.target.files ?? []);
    // Allows choosing the same files again after a reset.
    event.target.value = '';
    this.choose(files);
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(true);
  }

  protected onDragLeave(): void {
    this.dragging.set(false);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    if (this.importing()) return;
    this.choose(Array.from(event.dataTransfer?.files ?? []));
  }

  protected reset(): void {
    this.editVersion += 1;
    this.tooMany.set(false);
    this.reading.set(false);
    this.previewing.set(false);
    this.request.set(null);
    this.preview.set(null);
    this.result.set(null);
    this.failure.set(null);
  }

  private choose(files: readonly File[]): void {
    if (this.importing()) return;
    this.reset();
    if (files.length === 0) return;
    if (files.length > CAMT_MAX_FILES) {
      this.tooMany.set(true);
      return;
    }
    const version: number = this.editVersion;
    this.reading.set(true);
    Promise.all(
      files.map(async (file: File): Promise<StatementFile> => ({
        name: file.name,
        xml: await file.text(),
      })),
    ).then(
      (read: StatementFile[]): void => {
        if (version !== this.editVersion) return;
        this.reading.set(false);
        this.runPreview({ files: read }, version);
      },
      (error: unknown): void => {
        if (version !== this.editVersion) return;
        this.reading.set(false);
        this.failure.set(camtFailureOf(error));
      },
    );
  }

  private runPreview(request: StatementImportRequest, version: number): void {
    this.request.set(request);
    this.previewing.set(true);
    this.api.previewCamt(request).subscribe({
      next: (response: StatementPreviewResponse): void => {
        if (version !== this.editVersion) return;
        this.previewing.set(false);
        this.preview.set(response.statements);
      },
      error: (error: unknown): void => {
        if (version !== this.editVersion) return;
        this.previewing.set(false);
        this.failure.set(camtFailureOf(error));
      },
    });
  }

  protected runImport(): void {
    const request: StatementImportRequest | null = this.request();
    if (!this.canImport() || request === null) return;
    // Choosing other files meanwhile is blocked (`choose` ignores input while importing), so the
    // answer always belongs to the files that were sent.
    this.importing.set(true);
    this.failure.set(null);
    this.api.importCamt(request).subscribe({
      next: (response: StatementImportResult): void => {
        this.importing.set(false);
        this.result.set(response);
      },
      error: (error: unknown): void => {
        this.importing.set(false);
        this.failure.set(camtFailureOf(error));
      },
    });
  }
}
