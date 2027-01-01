import type { SerializedDockview } from 'dockview-angular';
import { createDefaultLayout } from '../../shared/docking/docking-arrangement';
import { isUsableLayout } from '../../shared/docking/docking-grid';
import type { DockingLayout } from '../../shared/docking/docking-layout';
import { FakeDockview } from '../../shared/docking/testing/fake-dockview';
import { BANK_CONNECTIONS_LAYOUT } from '../bank-connections/bank-connections.layout';
import { ACCOUNTS_LAYOUT } from './accounts.layout';

describe('ACCOUNTS_LAYOUT', () => {
  function saved(layout: DockingLayout): SerializedDockview {
    const dock: FakeDockview = new FakeDockview();
    createDefaultLayout({ api: dock.api, layout, title: () => 'title' });
    return dock.toJSON();
  }

  it('drops a layout saved when the page still had the connection panel', () => {
    const [account, ...others] = ACCOUNTS_LAYOUT.panels;
    const connection = BANK_CONNECTIONS_LAYOUT.panels.find((panel) => panel.id === 'connection');
    if (connection === undefined) throw new Error('no connection panel');
    const before: DockingLayout = {
      ...ACCOUNTS_LAYOUT,
      panels: [account, connection, ...others],
    };

    expect(isUsableLayout(saved(before), before)).toBe(true);
    expect(isUsableLayout(saved(before), ACCOUNTS_LAYOUT)).toBe(false);
    expect(isUsableLayout(saved(ACCOUNTS_LAYOUT), ACCOUNTS_LAYOUT)).toBe(true);
  });
});
