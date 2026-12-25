import { formatDate } from '@angular/common';
import {
  Injectable,
  type Signal,
  type WritableSignal,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import type { DatePreset, DatePresetUnit } from '@malva/shared/contracts/user-settings';
import { DatePresetService } from '../services/date-preset.service';
import { LocaleService } from '../services/locale.service';
import { TranslationService } from '../services/translation.service';
import {
  type DateRange,
  adjacentPeriod,
  resolvePreset,
  sameRange,
  wholePeriodUnit,
} from '../utils/date-range';

const SEARCH_DEBOUNCE_MS = 300;

/** How the period was chosen; the dates follow from it. */
type PeriodChoice =
  /** Nothing chosen yet: the user's first preset. */
  | { readonly kind: 'initial' }
  | { readonly kind: 'preset'; readonly id: string }
  /** Typed or stepped to; `null` = all dates. */
  | { readonly kind: 'range'; readonly range: DateRange | null };

/**
 * What the user has narrowed the data down to, for as long as the app is open (not saved). The
 * period applies on every page and is always the booking date; accounts, category and search apply to
 * the transactions.
 */
@Injectable({ providedIn: 'root' })
export class FilterStore {
  private readonly presetService = inject(DatePresetService);
  private readonly i18n = inject(TranslationService);
  private readonly locale = inject(LocaleService).locale;

  private readonly choice = signal<PeriodChoice>({ kind: 'initial' });

  /**
   * The preset the period follows. `null` for a typed or stepped range and for all dates. A preset
   * that was deleted meanwhile gives way to the first one.
   */
  readonly selectedPreset: Signal<DatePreset | null> = computed((): DatePreset | null => {
    const choice: PeriodChoice = this.choice();
    if (choice.kind === 'range') return null;
    const presets: readonly DatePreset[] = this.presetService.presets();
    const chosen: DatePreset | undefined =
      choice.kind === 'preset'
        ? presets.find((preset: DatePreset): boolean => preset.id === choice.id)
        : undefined;
    return chosen ?? presets[0] ?? null;
  });

  /** The booking dates shown, both ends inclusive; `null` = all dates. */
  readonly range: Signal<DateRange | null> = computed(
    (): DateRange | null => {
      const choice: PeriodChoice = this.choice();
      if (choice.kind === 'range') return choice.range;
      const preset: DatePreset | null = this.selectedPreset();
      return preset === null ? null : resolvePreset(preset, new Date());
    },
    { equal: sameRange },
  );

  /** `false` while the first preset is still being loaded, so `range` says "all dates" too early. */
  readonly periodReady: Signal<boolean> = computed(
    (): boolean =>
      this.choice().kind !== 'initial' ||
      this.presetService.loaded() ||
      this.presetService.loadError() !== null,
  );

  /** Unit of the previous/next steps: follows a relative preset, otherwise keeps its last value. */
  readonly stepUnit: WritableSignal<DatePresetUnit> = linkedSignal<
    DatePreset | null,
    DatePresetUnit
  >({
    source: this.selectedPreset,
    computation: (preset: DatePreset | null, previous): DatePresetUnit =>
      preset?.kind === 'relative' ? preset.unit : (previous?.value ?? 'month'),
  });

  /**
   * What the period is called: the preset's name, the calendar month, quarter or year it covers,
   * "All dates" or "Custom range". `null` for an unnamed fixed preset, whose name is its dates.
   */
  readonly periodName: Signal<string | null> = computed((): string | null => {
    const preset: DatePreset | null = this.selectedPreset();
    if (preset !== null && (preset.name !== null || preset.kind === 'relative')) {
      return this.presetService.label(preset);
    }
    const range: DateRange | null = this.range();
    if (range === null) return this.i18n.t('periodPicker.allDates');
    const whole: string | null = this.wholePeriodName(range);
    return whole ?? (preset === null ? this.i18n.t('periodPicker.custom') : null);
  });

  /** The period's dates as the user reads them; empty for all dates. */
  readonly periodDates: Signal<string> = computed((): string => {
    const range: DateRange | null = this.range();
    return range === null ? '' : this.formatDates(range);
  });

  /** The ISO dates for the export, `from – to`, or the "All dates" label. */
  readonly periodText: Signal<string> = computed((): string => {
    const range: DateRange | null = this.range();
    if (range === null) return this.i18n.t('periodPicker.allDates');
    return `${range.from ?? '…'} – ${range.to ?? '…'}`;
  });

  /** Empty = every account shown, so accounts that load late start out shown too. */
  readonly excludedAccountIds = signal<ReadonlySet<number>>(new Set<number>());

  /**
   * Only transactions of this category and its subcategories, or (`'none'`) those without one;
   * `null` = all.
   */
  readonly category = signal<number | 'none' | null>(null);

  /** The raw search text, bound to the input. */
  readonly searchInput = signal<string>('');
  private readonly debouncedSearch = signal<string>('');
  /** `searchInput`, delayed so typing does not re-filter ~10,000 rows on every keystroke. */
  readonly search: Signal<string> = this.debouncedSearch.asReadonly();

  constructor() {
    // The effect's cleanup clears a pending timer on every change and on destroy.
    effect((onCleanup) => {
      const value: string = this.searchInput();
      const timer: ReturnType<typeof setTimeout> = setTimeout(
        () => this.debouncedSearch.set(value),
        SEARCH_DEBOUNCE_MS,
      );
      onCleanup(() => clearTimeout(timer));
    });
  }

  selectPreset(preset: DatePreset): void {
    this.choice.set({ kind: 'preset', id: preset.id });
  }

  /** A range that belongs to no preset; `null` = all dates. */
  setRange(range: DateRange | null): void {
    this.choice.set({ kind: 'range', range });
  }

  /** Moves the range to the whole period before/after the current one, in the chosen unit. */
  step(direction: -1 | 1): void {
    this.setRange(adjacentPeriod(this.range(), { unit: this.stepUnit(), direction }, new Date()));
  }

  /** `from – to` in the active locale; an open end reads "from …" or "until …". */
  formatDates(range: DateRange): string {
    if (range.from === null && range.to === null) throw new Error('a range needs at least one end');
    if (range.to === null) return this.i18n.t('periodPicker.since', { date: this.day(range.from) });
    if (range.from === null) return this.i18n.t('periodPicker.until', { date: this.day(range.to) });
    if (range.from === range.to) return this.day(range.from);
    return `${this.day(range.from)} – ${this.day(range.to)}`;
  }

  private day(iso: string | null): string {
    if (iso === null) throw new Error('no date to format');
    return formatDate(iso, 'mediumDate', this.locale());
  }

  private wholePeriodName(range: DateRange): string | null {
    const unit: 'month' | 'quarter' | 'year' | null = wholePeriodUnit(range);
    if (unit === null || range.from === null) return null;
    const year: string = range.from.slice(0, 4);
    if (unit === 'year') return year;
    if (unit === 'month') return formatDate(range.from, 'LLLL y', this.locale());
    const quarter: number = Math.ceil(Number(range.from.slice(5, 7)) / 3);
    return this.i18n.t('periodPicker.quarter', { quarter, year });
  }
}
