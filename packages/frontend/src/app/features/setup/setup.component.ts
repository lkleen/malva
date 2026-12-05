import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { MeService } from '../../core/services/me.service';
import { LocaleService } from '../../core/services/locale.service';
import { TranslationService } from '../../core/services/translation.service';
import { DatabaseFormComponent } from './database-form/database-form.component';

/**
 * First run: the user's PostgreSQL database. The route is only reachable while the database is
 * unconfigured (see `setupGuard`).
 */
@Component({
  selector: 'app-setup',
  templateUrl: './setup.component.html',
  styleUrl: './setup.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatabaseFormComponent],
})
export class SetupComponent {
  private readonly router = inject(Router);
  private readonly locale = inject(LocaleService).locale;
  protected readonly i18n = inject(TranslationService);
  private readonly me = inject(MeService);

  /** Refreshes the user first: the app pages are guarded by it. */
  protected finish(): void {
    this.me.refresh().subscribe((): void => {
      void this.router.navigateByUrl(`/${this.locale()}/overview`);
    });
  }
}
