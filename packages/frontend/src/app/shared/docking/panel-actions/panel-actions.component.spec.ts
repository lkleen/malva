import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { DockviewGroupPanel, IDockviewPanel } from 'dockview-angular';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { DockingController } from '../docking.controller';
import { LAYOUT } from '../testing/docking-layout-fixture';
import { PanelActionsComponent } from './panel-actions.component';

describe('PanelActionsComponent', () => {
  let fixture: ComponentFixture<PanelActionsComponent>;
  const maximized = signal<string | null>(null);
  const docking = {
    layout: LAYOUT,
    maximized,
    titleOf: (id: string): string => `Title of ${id}`,
    toggleMaximized: vi.fn(),
    dock: vi.fn(),
    float: vi.fn(),
    closePanel: vi.fn(),
    focusPanel: vi.fn(),
  };

  beforeEach(() => {
    installMutationObserverMock();
    vi.clearAllMocks();
    maximized.set(null);
    TestBed.configureTestingModule({
      imports: [PanelActionsComponent],
      providers: [{ provide: DockingController, useValue: docking }],
    });
    fixture = TestBed.createComponent(PanelActionsComponent);
    // As dockview does it: written to the instance.
    fixture.componentInstance.group = { id: 'g1' } as DockviewGroupPanel;
    fixture.componentInstance.activePanel = { id: 'details' } as IDockviewPanel;
    fixture.componentInstance.location = { type: 'grid' };
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  function button(label: string): HTMLButtonElement {
    const found: HTMLButtonElement | null = (fixture.nativeElement as HTMLElement).querySelector(
      `button[aria-label="${label}"]`,
    );
    if (!found) throw new Error(`button "${label}" not rendered`);
    return found;
  }

  function menu(): HTMLElement[] {
    button('Arrange “Title of details”').click();
    fixture.detectChanges();
    return Array.from(document.querySelectorAll<HTMLElement>('[cdkMenuItem]'));
  }

  async function choose(label: string): Promise<void> {
    menu()
      .find((item: HTMLElement) => item.textContent?.trim() === label)
      ?.click();
    await new Promise((resolve) => setTimeout(resolve));
  }

  it('offers every way to arrange the front panel, and keeps the focus on it', async () => {
    expect(menu().map((item: HTMLElement) => item.textContent?.trim())).toEqual([
      'Dock left',
      'Dock right',
      'Dock at the bottom',
      'Float',
      'Close',
    ]);
    button('Arrange “Title of details”').click();
    await choose('Dock at the bottom');
    expect(docking.dock).toHaveBeenCalledWith('details', 'bottom');
    expect(docking.focusPanel).toHaveBeenCalledWith('details');
  });

  it('closes and floats the front panel', async () => {
    await choose('Float');
    expect(docking.float).toHaveBeenCalledWith('details');
    await choose('Close');
    expect(docking.closePanel).toHaveBeenCalledWith('details');
  });

  it('says whether its group is maximised', () => {
    button('Maximize').click();
    expect(docking.toggleMaximized).toHaveBeenCalledWith('details');
    maximized.set('g1');
    fixture.detectChanges();
    expect(button('Restore size')).toBeTruthy();
  });

  it('docks a floating panel where it belongs', () => {
    fixture.componentInstance.location = { type: 'floating' };
    fixture.detectChanges();
    button('Dock again').click();
    expect(docking.dock).toHaveBeenCalledWith('details', 'right');
  });
});
