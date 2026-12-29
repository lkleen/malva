import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { LocaleService } from '../../core/services/locale.service';
import { TabNavComponent } from '../../shared/components/tab-nav/tab-nav.component';
import { ViewToolbarComponent } from '../../shared/components/view-toolbar/view-toolbar.component';
import { ABOUT_TABS, AboutTab } from './about-tabs';
import { AboutStore } from './about.store';
import { AboutVersionComponent } from './about-version/about-version.component';

/** Which Malva is running, what the project is, and what changed with each release. */
@Component({
  selector: 'app-about',
  templateUrl: './about.component.html',
  styleUrl: './about.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, TabNavComponent, ViewToolbarComponent, AboutVersionComponent],
  // The version header and the release notes tab share one load of `/api/about`.
  providers: [AboutStore],
})
export class AboutComponent {
  protected readonly locale = inject(LocaleService).locale;
  protected readonly tabs: readonly AboutTab[] = ABOUT_TABS;
}
