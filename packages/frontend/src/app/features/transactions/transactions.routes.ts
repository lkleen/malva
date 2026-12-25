import { Routes } from '@angular/router';
import { draftGuard } from '../../core/drafts/draft-guard';
import { TransactionsComponent } from './transactions.component';

/** Mounted at `/:locale/transactions`. The two old tabs lead to the view that replaced them. */
export const TRANSACTIONS_ROUTES: Routes = [
  { path: '', pathMatch: 'full', component: TransactionsComponent, canDeactivate: [draftGuard] },
  { path: 'list', redirectTo: '' },
  { path: 'categories', redirectTo: '' },
];
