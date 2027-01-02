import type { IDockviewPanel } from 'dockview-angular';
import {
  addSidePanel,
  createDefaultLayout,
  type DockingContext,
} from '../../shared/docking/docking-arrangement';
import { sidePanelOf } from '../../shared/docking/docking-layout';
import { FakeDockview, type FakePanel } from '../../shared/docking/testing/fake-dockview';
import { BANK_CONNECTIONS_LAYOUT } from './bank-connections.layout';

describe('BANK_CONNECTIONS_LAYOUT', () => {
  let dock: FakeDockview;
  let context: DockingContext;

  beforeEach(() => {
    dock = new FakeDockview();
    context = { api: dock.api, layout: BANK_CONNECTIONS_LAYOUT, title: () => 'title' };
  });

  function panel(id: string): FakePanel {
    const found: FakePanel | undefined = dock.getPanel(id);
    if (!found) throw new Error(`panel "${id}" is not open`);
    return found;
  }

  it('has the sync below everything and the connection beside the list', () => {
    const addPanel = vi.spyOn(dock, 'addPanel');
    createDefaultLayout(context);

    const main = panel('connections').group;
    expect(addPanel).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sync', position: { direction: 'below' } }),
    );
    expect(addPanel).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'connection',
        position: { referenceGroup: main, direction: 'right' },
      }),
    );
    expect(panel('sync').group.height).toBe(295);
    expect(panel('connection').group.width).toBe(420);
  });

  it.each(['sync', 'connection'])('opens the closed %s panel where it was', (id: string) => {
    createDefaultLayout(context);
    const side = panel(id).group.side;
    dock.removePanel(panel(id));

    const added: IDockviewPanel = addSidePanel(context, sidePanelOf(BANK_CONNECTIONS_LAYOUT, id));
    expect(added.id).toBe(id);
    expect(panel(id).group.side).toBe(side);
  });
});
