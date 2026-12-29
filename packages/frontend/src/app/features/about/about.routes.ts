import { Routes } from '@angular/router';
import { AboutComponent } from './about.component';
import { ABOUT_TABS, AboutTab } from './about-tabs';

const firstTab: AboutTab | undefined = ABOUT_TABS[0];
if (!firstTab) throw new Error('ABOUT_TABS must contain at least one tab');

/** Mounted at `/:locale/about`: the shell with one lazy child route per tab. */
export const ABOUT_ROUTES: Routes = [
  {
    path: '',
    component: AboutComponent,
    children: [
      { path: '', pathMatch: 'full', redirectTo: firstTab.path },
      ...ABOUT_TABS.map((tab: AboutTab) => ({
        path: tab.path,
        loadComponent: tab.loadComponent,
      })),
    ],
  },
];
