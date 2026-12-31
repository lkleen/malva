import type { Type } from '@angular/core';
import type { Me } from '@malva/shared/contracts/user';
import { TabNavItem } from '../../shared/components/tab-nav/tab-nav.component';

export interface SettingsTab extends TabNavItem {
  /** `path` is the child route segment: `/:locale/settings/<path>`. */
  loadComponent: () => Promise<Type<unknown>>;
  /** Hidden from, and closed to, everyone but owners. */
  readonly ownerOnly?: true;
  /** Only with `DATA_SOURCE=postgres`: there is nothing to manage with `local` or `demo`. */
  readonly postgresOnly?: true;
}

/**
 * Whether `me` may open `tab`; drives the tab bar and the route guard. `null`: the user is not
 * known yet, so only unrestricted tabs are open.
 */
export function isTabOpen(tab: SettingsTab, me: Me | null): boolean {
  if (tab.ownerOnly && me?.role !== 'owner') return false;
  if (tab.postgresOnly && me?.dataSource !== 'postgres') return false;
  return true;
}

/**
 * Single source for the settings child routes and the tab bar. The first tab is the default, and
 * where a closed tab leads, so it must be open to everyone.
 */
export const SETTINGS_TABS: readonly SettingsTab[] = [
  {
    path: 'date-presets',
    labelKey: 'settings.tab.datePresets',
    loadComponent: () =>
      import('./date-presets/date-presets.component').then((m) => m.DatePresetsComponent),
  },
  {
    path: 'layouts',
    labelKey: 'settings.tab.layouts',
    loadComponent: () =>
      import('./layouts/layouts-tab.component').then((m) => m.LayoutsTabComponent),
  },
  {
    path: 'database',
    labelKey: 'settings.tab.database',
    ownerOnly: true,
    loadComponent: () =>
      import('./database/database-tab.component').then((m) => m.DatabaseTabComponent),
  },
  {
    path: 'import',
    labelKey: 'settings.tab.import',
    ownerOnly: true,
    loadComponent: () =>
      import('../import/import-tab/import-tab.component').then((m) => m.ImportTabComponent),
  },
  {
    path: 'users',
    labelKey: 'settings.tab.users',
    ownerOnly: true,
    postgresOnly: true,
    loadComponent: () => import('./users/users-tab.component').then((m) => m.UsersTabComponent),
  },
];
