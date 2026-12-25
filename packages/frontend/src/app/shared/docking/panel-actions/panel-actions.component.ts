import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import type { ConnectedPosition } from '@angular/cdk/overlay';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { DockviewGroupLocation, DockviewGroupPanel, IDockviewPanel } from 'dockview-angular';
import type { TranslationKey } from '../../../core/models/translation.model';
import { TranslationService } from '../../../core/services/translation.service';
import { type DockSide, sidePanelOf } from '../docking-layout';
import { DockingController } from '../docking.controller';

const DOCK_KEYS: readonly { readonly side: DockSide; readonly labelKey: TranslationKey }[] = [
  { side: 'left', labelKey: 'docking.dockLeft' },
  { side: 'right', labelKey: 'docking.dockRight' },
  { side: 'bottom', labelKey: 'docking.dockBottom' },
];

/**
 * At the end of every tab strip: maximise, and the menu that arranges the front panel without
 * dragging. dockview creates it and writes `group`, `activePanel` and `location` to the instance,
 * which is why they are setters and not inputs.
 */
@Component({
  selector: 'app-panel-actions',
  templateUrl: './panel-actions.component.html',
  styleUrl: './panel-actions.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkMenu, CdkMenuItem, CdkMenuTrigger],
})
export class PanelActionsComponent {
  protected readonly i18n = inject(TranslationService);
  private readonly docking = inject(DockingController);

  private readonly groupId = signal<string | null>(null);
  private readonly panelId = signal<string | null>(null);
  protected readonly floating = signal<boolean>(false);

  set group(group: DockviewGroupPanel) {
    this.groupId.set(group.id);
  }

  set activePanel(panel: IDockviewPanel | undefined) {
    this.panelId.set(panel?.id ?? null);
  }

  set location(location: DockviewGroupLocation | undefined) {
    this.floating.set(location?.type === 'floating');
  }

  protected readonly sides: typeof DOCK_KEYS = DOCK_KEYS;
  protected readonly maximized = computed<boolean>(
    () => this.groupId() !== null && this.docking.maximized() === this.groupId(),
  );
  protected readonly title = computed<string>(() => {
    const id: string | null = this.panelId();
    return id === null ? '' : this.docking.titleOf(id);
  });

  protected readonly menuPositions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
    { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
  ];

  protected toggleMaximized(): void {
    this.docking.toggleMaximized(this.front());
  }

  /** Out of a floating window, back to where the panel belongs. */
  protected dockAgain(): void {
    const id: string = this.front();
    this.run(id, (): void => this.docking.dock(id, sidePanelOf(this.docking.layout, id).side));
  }

  protected dock(side: DockSide): void {
    const id: string = this.front();
    this.run(id, (): void => this.docking.dock(id, side));
  }

  protected float(): void {
    const id: string = this.front();
    this.run(id, (): void => this.docking.float(id));
  }

  protected close(): void {
    const id: string = this.front();
    this.run(id, (): void => this.docking.closePanel(id));
  }

  private run(id: string, command: () => void): void {
    command();
    // After the menu has closed: it gives the focus back to its button, which may be gone.
    setTimeout((): void => this.docking.focusPanel(id));
  }

  private front(): string {
    const id: string | null = this.panelId();
    if (id === null) throw new Error('the group has no panel');
    return id;
  }
}
