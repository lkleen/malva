import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import { accessGuard, appGuard, setupGuard } from './core/guards/access.guard';
import { supportedLocaleGuard } from './core/guards/supported-locale.guard';
import { LocaleService } from './core/services/locale.service';

/** Bare and unsupported-locale URLs land on the browser's preferred supported locale. */
const redirectToPreferredLocale = (): string =>
  `/${inject(LocaleService).detectPreferred()}/overview`;

export const routes: Routes = [
  {
    // First run, for the owner: the guard sends everyone else on.
    path: ':locale/setup',
    canMatch: [supportedLocaleGuard, setupGuard],
    loadComponent: () => import('./features/setup/setup.component').then((m) => m.SetupComponent),
  },
  {
    // Before `:locale`: for a user without a role, or while an owner has to fix the database.
    path: ':locale/access',
    canMatch: [supportedLocaleGuard, accessGuard],
    loadComponent: () =>
      import('./features/access/access.component').then((m) => m.AccessComponent),
  },
  {
    // Before `:locale`: which Malva runs can be read before a database is set up.
    path: ':locale/about',
    canMatch: [supportedLocaleGuard],
    loadChildren: () => import('./features/about/about.routes').then((m) => m.ABOUT_ROUTES),
  },
  {
    // Everything else needs a role and the database: without them the guard redirects.
    path: ':locale',
    canMatch: [supportedLocaleGuard, appGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'overview' },
      {
        path: 'overview',
        loadComponent: () =>
          import('./features/overview/overview.component').then((m) => m.OverviewComponent),
      },
      {
        path: 'bank-connections',
        loadChildren: () =>
          import('./features/bank-connections/bank-connections.routes').then(
            (m) => m.BANK_CONNECTIONS_ROUTES,
          ),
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
