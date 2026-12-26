import type { DockingLayout } from '../../shared/docking/docking-layout';
import { HistoryPanelComponent } from '../panels/history-panel/history-panel.component';
import { RecentPanelComponent } from '../panels/recent-panel/recent-panel.component';
import { BalancesPanelComponent } from './balances-panel/balances-panel.component';
import { CockpitComponent } from './cockpit/cockpit.component';

export const OVERVIEW_LAYOUT: DockingLayout = {
  storageKey: 'overview',
  main: { id: 'cockpit', titleKey: 'overview.title', component: CockpitComponent },
  panels: [
    {
      id: 'accounts',
      titleKey: 'accounts.title',
      component: BalancesPanelComponent,
      side: 'left',
      size: 270,
    },
    {
      id: 'transactions',
      titleKey: 'overview.recentTransactions',
      component: RecentPanelComponent,
      side: 'right',
      size: 340,
    },
    {
      id: 'history',
      titleKey: 'historyPanel.title',
      component: HistoryPanelComponent,
      side: 'bottom',
      size: 220,
    },
  ],
};
