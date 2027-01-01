import { Routes } from '@angular/router';
import { draftGuard } from '../../core/drafts/draft-guard';
import { BankConnectionsComponent } from './bank-connections.component';

/** Mounted at `/:locale/bank-connections`. */
export const BANK_CONNECTIONS_ROUTES: Routes = [
  { path: '', pathMatch: 'full', component: BankConnectionsComponent, canDeactivate: [draftGuard] },
];
