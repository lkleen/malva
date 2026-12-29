import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import { databaseConfiguredGuard, setupGuard } from './core/guards/database-configured.guard';
import { supportedLocaleGuard } from './core/guards/supported-locale.guard';
import { LocaleService } from './core/services/locale.service';

/** Bare and unsupported-locale URLs land on the browser's preferred supported locale. */
const redirectToPreferredLocale = (): string =>
  `/${inject(LocaleService).detectPreferred()}/overview`;

export const routes: Routes = [
  {
    // First run: the guard sends users with a configured database on to the app.
    path: ':locale/setup',
    canMatch: [supportedLocaleGuard, setupGuard],
    loadComponent: () => import('./features/setup/setup.component').then((m) => m.SetupComponent),
  },
  {
    // Before `:locale`: which Malva runs can be read before a database is set up.
    path: ':locale/about',
    canMatch: [supportedLocaleGuard],
    loadChildren: () => import('./features/about/about.routes').then((m) => m.ABOUT_ROUTES),
  },
  {
    // Everything else needs the user's database: without it the guard redirects to setup.
    path: ':locale',
    canMatch: [supportedLocaleGuard, databaseConfiguredGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'overview' },
      {
        path: 'overview',
        loadComponent: () =>
          import('./features/overview/overview.component').then((m) => m.OverviewComponent),
      },
      {
        path: 'accounts',
        loadChildren: () =>
          import('./features/accounts/accounts.routes').then((m) => m.ACCOUNTS_ROUTES),
      },
      {
        path: 'transactions',
        loadChildren: () =>
          import('./features/transactions/transactions.routes').then((m) => m.TRANSACTIONS_ROUTES),
      },
      {
        path: 'categories',
        loadChildren: () =>
          import('./features/categories/categories.routes').then((m) => m.CATEGORIES_ROUTES),
      },
      {
        path: 'settings',
        loadChildren: () =>
          import('./features/settings/settings.routes').then((m) => m.SETTINGS_ROUTES),
      },
    ],
  },
  { path: '**', redirectTo: redirectToPreferredLocale },
];
