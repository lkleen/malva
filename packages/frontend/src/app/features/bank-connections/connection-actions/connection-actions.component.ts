import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import type { ConnectedPosition } from '@angular/cdk/overlay';
import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import { TranslationService } from '../../../core/services/translation.service';

/** The menu hangs from the trigger's trailing edge. */
const MENU_POSITIONS: ConnectedPosition[] = [
  { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
  { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
];

/**
 * The actions in a connection's group header: "Sync now" and the ⋮ menu (Settings, Remove), built
 * on `@angular/cdk/menu`, which owns focus, keyboard navigation and dismissal.
 */
@Component({
  selector: 'app-connection-actions',
  templateUrl: './connection-actions.component.html',
  styleUrl: './connection-actions.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkMenu, CdkMenuItem, CdkMenuTrigger],
})
export class ConnectionActionsComponent {
  protected readonly i18n = inject(TranslationService);

  readonly connection = input.required<BankConnection>();
  /** A sync of this connection runs: "Sync now" is disabled. */
  readonly syncing = input<boolean>(false);
  readonly syncNow = output<void>();
  readonly openSettings = output<void>();
  readonly remove = output<void>();

  protected readonly menuPositions: ConnectedPosition[] = MENU_POSITIONS;
}
