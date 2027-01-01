import { Routes } from '@angular/router';
import { AccountsComponent } from './accounts.component';

/** Mounted at `/:locale/accounts`. */
export const ACCOUNTS_ROUTES: Routes = [
  { path: '', pathMatch: 'full', component: AccountsComponent },
];
