import type { Type } from '@angular/core';
import { TabNavItem } from '../../shared/components/tab-nav/tab-nav.component';

export interface AboutTab extends TabNavItem {
  /** `path` is the child route segment: `/:locale/about/<path>`. */
  loadComponent: () => Promise<Type<unknown>>;
}

/** Single source for the About child routes and the tab bar. The first tab is the default. */
export const ABOUT_TABS: readonly AboutTab[] = [
  {
    path: 'project',
    labelKey: 'about.tabs.project',
    loadComponent: () =>
      import('./project-tab/project-tab.component').then((m) => m.ProjectTabComponent),
  },
  {
    path: 'release-notes',
    labelKey: 'about.tabs.releaseNotes',
    loadComponent: () =>
      import('./release-notes-tab/release-notes-tab.component').then(
        (m) => m.ReleaseNotesTabComponent,
      ),
  },
];
