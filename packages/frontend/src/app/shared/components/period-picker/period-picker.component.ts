import { ConnectedPosition, OverlayModule } from '@angular/cdk/overlay';
import {
  ChangeDetectionStrategy,
  Component,
  Signal,
  computed,
  inject,
  signal,
} from '@angular/core';
import type { DatePresetUnit } from '@malva/shared/contracts/user-settings';
import { FilterStore } from '../../../core/finance/filter.store';
import { TranslationService } from '../../../core/services/translation.service';
import { PeriodPanelComponent } from './period-panel.component';

/**
 * The period every page shows, in the toolbar: previous and next period around the current one,
 * which opens the {@link PeriodPanelComponent} to choose another. The period itself lives in the
 * {@link FilterStore}, shared by all pages.
 */
@Component({
  selector: 'app-period-picker',
  templateUrl: './period-picker.component.html',
  styleUrl: './period-picker.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [OverlayModule, PeriodPanelComponent],
})
export class PeriodPickerComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly filter = inject(FilterStore);

  protected readonly isOpen = signal<boolean>(false);

  protected readonly triggerAriaLabel: Signal<string> = computed((): string =>
    [this.i18n.t('periodPicker.period'), this.filter.periodName() ?? '', this.filter.periodDates()]
      .filter((part: string): boolean => part !== '')
      .join(', '),
  );

  protected readonly panelPositions: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
  ];

  /**
   * Also on a backdrop click and on Escape (the CDK overlay detaches itself then). Focus goes back
   * to the trigger through the panel's `cdkTrapFocusAutoCapture`.
   */
  protected close(): void {
    this.isOpen.set(false);
  }

  protected unitLabel(unit: DatePresetUnit): string {
    return this.i18n.t(`settings.unit.${unit}`);
  }
}
