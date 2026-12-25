import type { DockingLayout } from '../../shared/docking/docking-layout';
import { AccountsPanelComponent } from '../panels/accounts-panel/accounts-panel.component';
import { CategoriesPanelComponent } from '../panels/categories-panel/categories-panel.component';
import { HistoryPanelComponent } from '../panels/history-panel/history-panel.component';
import { TRANSACTION_PANEL_ID } from '../panels/transaction-panel/transaction-editor';
import { TransactionPanelComponent } from '../panels/transaction-panel/transaction-panel.component';
import { TransactionsListComponent } from './list/transactions-list.component';

export const TRANSACTIONS_LAYOUT: DockingLayout = {
  storageKey: 'transactions',
  main: { id: 'table', titleKey: 'transactions.title', component: TransactionsListComponent },
  panels: [
    {
      id: 'accounts',
      titleKey: 'accounts.title',
      component: AccountsPanelComponent,
      side: 'left',
      size: 270,
      share: 2,
    },
    {
      id: 'categories',
      titleKey: 'categories.title',
      component: CategoriesPanelComponent,
      side: 'left',
      size: 270,
      share: 3,
    },
    {
      id: TRANSACTION_PANEL_ID,
      titleKey: 'transactions.edit.title',
      component: TransactionPanelComponent,
      side: 'right',
      size: 300,
    },
    {
      id: 'history',
      titleKey: 'historyPanel.title',
      component: HistoryPanelComponent,
      side: 'bottom',
      size: 200,
    },
  ],
};
