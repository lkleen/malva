import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { LocaleService } from '../../core/services/locale.service';
import { TabNavComponent } from '../../shared/components/tab-nav/tab-nav.component';
import { ViewToolbarComponent } from '../../shared/components/view-toolbar/view-toolbar.component';
import { SETTINGS_TABS, SettingsTab } from './settings-tabs';

@Component({
  selector: 'app-settings',
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, TabNavComponent, ViewToolbarComponent],
})
export class SettingsComponent {
  protected readonly locale = inject(LocaleService).locale;
  protected readonly tabs: readonly SettingsTab[] = SETTINGS_TABS;
}
