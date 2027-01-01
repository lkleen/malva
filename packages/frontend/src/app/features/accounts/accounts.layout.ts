import type { DockingLayout } from '../../shared/docking/docking-layout';
import { AccountPanelComponent } from '../panels/account-panel/account-panel.component';
import { HistoryPanelComponent } from '../panels/history-panel/history-panel.component';
import { RecentPanelComponent } from '../panels/recent-panel/recent-panel.component';
import { AccountsListComponent } from './list/accounts-list.component';

export const ACCOUNTS_LAYOUT: DockingLayout = {
  storageKey: 'accounts',
  main: { id: 'accounts', titleKey: 'accounts.title', component: AccountsListComponent },
  panels: [
    {
      id: 'account',
      titleKey: 'accountPanel.title',
      component: AccountPanelComponent,
      side: 'right',
      size: 360,
    },
    {
      id: 'transactions',
      titleKey: 'overview.recentTransactions',
      component: RecentPanelComponent,
      side: 'bottom',
      size: 240,
    },
    {
      id: 'history',
      titleKey: 'historyPanel.title',
      component: HistoryPanelComponent,
      side: 'bottom',
      size: 240,
      tabWith: 'transactions',
    },
  ],
};
