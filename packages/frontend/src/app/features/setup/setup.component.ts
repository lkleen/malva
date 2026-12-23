import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import type { ImportStatus } from '@malva/shared/contracts/import';
import { ApiService } from '../../core/services/api.service';
import { MeService } from '../../core/services/me.service';
import { LocaleService } from '../../core/services/locale.service';
import { TranslationService } from '../../core/services/translation.service';
import { FullPageLoadService } from '../import/full-page-load.service';
import { HibiscusImportComponent } from '../import/hibiscus-import/hibiscus-import.component';
import { TraceIdComponent } from '../../shared/components/trace-id/trace-id.component';
import { requestFailureOf, type RequestFailure } from '../../core/utils/trace-id';
import { DatabaseFormComponent } from './database-form/database-form.component';

/**
 * First run: the user's PostgreSQL database, then an optional import of a Hibiscus database (only
 * offered while the import is available). The route is only reachable while the database is
 * unconfigured (see `setupGuard`); the component stays mounted after the save, so step two needs
 * no route.
 */
@Component({
  selector: 'app-setup',
  templateUrl: './setup.component.html',
  styleUrl: './setup.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatabaseFormComponent, HibiscusImportComponent, TraceIdComponent],
})
export class SetupComponent {
  private readonly pageLoad = inject(FullPageLoadService);
  private readonly locale = inject(LocaleService).locale;
  protected readonly i18n = inject(TranslationService);
  private readonly me = inject(MeService);
  private readonly api = inject(ApiService);

  protected readonly step = signal<'database' | 'import'>('database');
  /** The setup is stored, but the app could not be opened. */
  protected readonly finishError = signal<RequestFailure | null>(null);

  /** The database is saved: offer the import when it is available, otherwise finish. */
  protected onDatabaseSaved(): void {
    this.api.getImportStatus().subscribe({
      next: (status: ImportStatus): void => {
        if (status.available) this.step.set('import');
        else this.finish();
      },
      // The import step asks again, and says so when that fails too; it can be skipped.
      error: (): void => this.step.set('import'),
    });
  }

  /** Refreshes the user first: the app pages are guarded by it. */
  protected finish(): void {
    this.finishError.set(null);
    this.me.refresh().subscribe({
      next: (): void => {
        // A full load: services created at startup (table densities) ran before the database existed.
        this.pageLoad.load(`/${this.locale()}/overview`);
      },
      error: (failure: unknown): void => this.finishError.set(requestFailureOf(failure)),
    });
  }
}
