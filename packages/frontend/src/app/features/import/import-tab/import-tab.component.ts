import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { LocaleService } from '../../../core/services/locale.service';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import { FullPageLoadService } from '../full-page-load.service';
import { CamtImportComponent } from '../camt-import/camt-import.component';
import { HibiscusImportComponent } from '../hibiscus-import/hibiscus-import.component';

/** Settings tab: import CAMT bank statements or an existing Hibiscus database. The demo cannot import. */
@Component({
  selector: 'app-import-tab',
  templateUrl: './import-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HibiscusImportComponent, CamtImportComponent],
})
export class ImportTabComponent {
  private readonly pageLoad = inject(FullPageLoadService);
  private readonly locale = inject(LocaleService).locale;
  protected readonly me = inject(MeService);
  protected readonly i18n = inject(TranslationService);

  /** A full load, so services that loaded before the import (densities, presets) start fresh. */
  protected toOverview(): void {
    this.pageLoad.load(`/${this.locale()}/overview`);
  }
}
