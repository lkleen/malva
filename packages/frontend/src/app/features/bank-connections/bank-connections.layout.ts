import type { DockingLayout } from '../../shared/docking/docking-layout';
import { CONNECTION_PANEL_ID } from '../panels/connection-panel/connection-editor';
import { ConnectionPanelComponent } from '../panels/connection-panel/connection-panel.component';
import { SyncPanelComponent } from '../panels/sync-panel/sync-panel.component';
import { SYNC_PANEL_ID } from './connection-link';
import { BankConnectionsListComponent } from './list/bank-connections-list.component';

export const BANK_CONNECTIONS_LAYOUT: DockingLayout = {
  storageKey: 'bank-connections',
  main: {
    id: 'connections',
    titleKey: 'bankConnections.title',
    component: BankConnectionsListComponent,
  },
  panels: [
    {
      id: SYNC_PANEL_ID,
      titleKey: 'syncPanel.title',
      component: SyncPanelComponent,
      side: 'right',
      size: 420,
      share: 8,
    },
    {
      id: CONNECTION_PANEL_ID,
      titleKey: 'connectionPanel.title',
      component: ConnectionPanelComponent,
      side: 'right',
      size: 420,
      share: 7,
    },
  ],
};
