import { CdkMenu, CdkMenuItem, CdkMenuItemCheckbox, CdkMenuTrigger } from '@angular/cdk/menu';
import type { ConnectedPosition } from '@angular/cdk/overlay';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslationService } from '../../../core/services/translation.service';
import { DockingController } from '../docking.controller';

/** Toolbar menu of a docked view: opens and closes its panels and resets the arrangement. */
@Component({
  selector: 'app-panels-menu',
  templateUrl: './panels-menu.component.html',
  styleUrl: './panels-menu.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkMenu, CdkMenuItem, CdkMenuItemCheckbox, CdkMenuTrigger],
})
export class PanelsMenuComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly docking = inject(DockingController);

  protected readonly menuPositions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
  ];
}
