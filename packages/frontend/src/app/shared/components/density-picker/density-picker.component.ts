import { CdkMenu, CdkMenuItemRadio, CdkMenuTrigger } from '@angular/cdk/menu';
import type { ConnectedPosition } from '@angular/cdk/overlay';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { TableDensity, TableViewId } from '@malva/shared/contracts/user-settings';
import type { TranslationKey } from '../../../core/models/translation.model';
import { TABLE_DENSITIES, TableDensityService } from '../../../core/services/table-density.service';
import { TranslationService } from '../../../core/services/translation.service';
import { TraceIdComponent } from '../trace-id/trace-id.component';

/** A toolbar menu choosing the density of one table view; saved per user. */
@Component({
  selector: 'app-density-picker',
  templateUrl: './density-picker.component.html',
  styleUrl: './density-picker.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkMenu, CdkMenuItemRadio, CdkMenuTrigger, TraceIdComponent],
})
export class DensityPickerComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly densities = inject(TableDensityService);

  readonly view = input.required<TableViewId>();

  protected readonly options: readonly TableDensity[] = TABLE_DENSITIES;
  protected readonly menuPositions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
  ];
  protected readonly current = computed((): TableDensity =>
    this.densities.densityFor(this.view())(),
  );

  protected labelKey(id: TableDensity): TranslationKey {
    return `density.${id}`;
  }

  protected choose(id: TableDensity): void {
    this.densities.save(this.view(), id);
  }
}
