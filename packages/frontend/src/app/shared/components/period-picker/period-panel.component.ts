import { CdkTrapFocus } from '@angular/cdk/a11y';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Signal,
  computed,
  effect,
  inject,
  output,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { DatePreset, DatePresetUnit } from '@malva/shared/contracts/user-settings';
import { FilterStore } from '../../../core/finance/filter.store';
import { DatePresetService } from '../../../core/services/date-preset.service';
import { LocaleService } from '../../../core/services/locale.service';
import { TranslationService } from '../../../core/services/translation.service';
import {
  DATE_PRESET_UNITS,
  DateRange,
  resolvePreset,
  sameRange,
} from '../../../core/utils/date-range';
import { type RequestFailure } from '../../../core/utils/trace-id';
import { TraceIdComponent } from '../trace-id/trace-id.component';

/** A row: the preset and the dates it resolves to on the day the panel was opened. */
export interface PeriodPresetItem {
  readonly preset: DatePreset;
  readonly label: string;
  readonly dates: string;
}

let nextId = 0;

/**
 * What the period picker opens: the user's presets, "All dates", free From/To dates and the unit
 * its arrows step by. Every preset row shows the dates it resolves to today, so a relative preset
 * is never a guess. Created anew each time it opens.
 */
@Component({
  selector: 'app-period-panel',
  templateUrl: './period-panel.component.html',
  styleUrl: './period-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkTrapFocus, RouterLink, TraceIdComponent],
})
export class PeriodPanelComponent {
  private readonly presetService = inject(DatePresetService);
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  protected readonly filter = inject(FilterStore);

  /** A preset, "All dates" or the settings were chosen: nothing left to do here. */
  readonly closed = output<void>();

  /** Radios in one group need a shared name; unique per instance. */
  protected readonly unitGroup: string = `period-panel-unit-${nextId++}`;
  protected readonly units: readonly DatePresetUnit[] = DATE_PRESET_UNITS;
  protected readonly loadError: Signal<RequestFailure | null> = this.presetService.loadError;

  protected readonly items: Signal<readonly PeriodPresetItem[]> = computed(
    (): readonly PeriodPresetItem[] => {
      const today: Date = new Date();
      return this.presetService.presets().map((preset: DatePreset): PeriodPresetItem => {
        const dates: string = this.filter.formatDates(resolvePreset(preset, today));
        // The generated name of an unnamed fixed preset would only repeat its dates.
        const nameless: boolean = preset.kind === 'fixed' && preset.name === null;
        return nameless
          ? { preset, label: dates, dates: '' }
          : { preset, label: this.presetService.label(preset), dates };
      });
    },
  );

  protected readonly allDatesSelected: Signal<boolean> = computed(
    (): boolean => this.filter.range() === null && this.filter.selectedPreset() === null,
  );

  private readonly fromInput = viewChild.required<ElementRef<HTMLInputElement>>('fromInput');
  private readonly toInput = viewChild.required<ElementRef<HTMLInputElement>>('toInput');

  /**
   * The range the user last produced by typing (`undefined` = none yet). The date inputs are deliberately *not* bound with `[value]`: writing `value` into a
   * native date field resets Chrome's segment typing, so typing a year digit by digit ("2", "20",
   * "202", "2025" — each a valid date to Chrome, years 0002…2025) would restart at every digit and
   * end on a wrong year. The fields are written only when the range comes from elsewhere.
   */
  private typedRange: DateRange | null | undefined = undefined;

  constructor() {
    // Mirrors every range that did not come from typing into the fields, including their mutual
    // `min`/`max`.
    effect((): void => {
      const range: DateRange | null = this.filter.range();
      if (this.typedRange !== undefined && sameRange(range, this.typedRange)) return;
      const from: HTMLInputElement = this.fromInput().nativeElement;
      const to: HTMLInputElement = this.toInput().nativeElement;
      this.writeField(from, range?.from ?? null);
      this.writeField(to, range?.to ?? null);
      from.max = range?.to ?? '';
      to.min = range?.from ?? '';
    });
  }

  protected selectPreset(preset: DatePreset): void {
    this.filter.selectPreset(preset);
    this.closed.emit();
  }

  protected selectAllDates(): void {
    this.filter.setRange(null);
    this.closed.emit();
  }

  protected unitLabel(unit: DatePresetUnit): string {
    return this.i18n.t(`settings.unit.${unit}`);
  }

  protected onFromInput(event: Event): void {
    const from: string | null | undefined = this.valueOf(event);
    if (from === undefined) return;
    // Only the *other* field's limit is updated: touching the field being typed in would reset it.
    this.toInput().nativeElement.min = from ?? '';
    this.editRange({ from, to: this.filter.range()?.to ?? null });
  }

  protected onToInput(event: Event): void {
    const to: string | null | undefined = this.valueOf(event);
    if (to === undefined) return;
    this.fromInput().nativeElement.max = to ?? '';
    this.editRange({ from: this.filter.range()?.from ?? null, to });
  }

  /** A hand-edited range belongs to no preset; clearing both ends is the same as no range. */
  private editRange(range: DateRange): void {
    const next: DateRange | null = range.from === null && range.to === null ? null : range;
    this.typedRange = next;
    this.filter.setRange(next);
  }

  /**
   * An empty `<input type="date">` is an open end (`null`). `undefined` means the user is still
   * typing the year: Chrome reports each digit as a full date (0002, 0020, 0202), and filtering on
   * those would empty the table mid-typing, so a year below 1000 is not applied yet.
   */
  private valueOf(event: Event): string | null | undefined {
    const target: EventTarget | null = event.target;
    if (!(target instanceof HTMLInputElement)) throw new Error('expected a date input event');
    if (target.value === '') return null;
    return Number(target.value.slice(0, 4)) < 1000 ? undefined : target.value;
  }

  /** Writes only on an actual change, so an unchanged field keeps the user's caret/segment. */
  private writeField(input: HTMLInputElement, value: string | null): void {
    const next: string = value ?? '';
    if (input.value !== next) input.value = next;
  }
}
