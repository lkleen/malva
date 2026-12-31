import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterOutlet } from '@angular/router';
import type { Me } from '@malva/shared/contracts/user';
import { LocaleService } from '../../core/services/locale.service';
import { MeService } from '../../core/services/me.service';
import { TabNavComponent } from '../../shared/components/tab-nav/tab-nav.component';
import { ViewToolbarComponent } from '../../shared/components/view-toolbar/view-toolbar.component';
import { SETTINGS_TABS, SettingsTab, isTabOpen } from './settings-tabs';

@Component({
  selector: 'app-settings',
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, TabNavComponent, ViewToolbarComponent],
})
export class SettingsComponent {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly me = inject(MeService).me;
  protected readonly locale = inject(LocaleService).locale;
  protected readonly tabs = computed<readonly SettingsTab[]>(() => {
    const me: Me | null = this.me();
    return SETTINGS_TABS.filter((tab: SettingsTab): boolean => isTabOpen(tab, me));
  });

  constructor() {
    // The guard only runs on navigation: leave a tab that a role change has closed.
    effect((): void => {
      const open: readonly SettingsTab[] = this.tabs();
      if (this.me() === null) return;
      untracked((): void => this.leaveClosedTab(open));
    });
  }

  private leaveClosedTab(open: readonly SettingsTab[]): void {
    const current: string | undefined = this.route.snapshot.firstChild?.routeConfig?.path;
    if (!current || open.some((tab: SettingsTab): boolean => tab.path === current)) return;
    const fallback: SettingsTab | undefined = open[0];
    if (!fallback) throw new Error('No settings tab is open');
    void this.router.navigate([fallback.path], { relativeTo: this.route });
  }
}
