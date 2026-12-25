import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { DatePresetList } from '@malva/shared/contracts/user-settings';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { FilterStore } from '../../../core/finance/filter.store';
import { DateRange } from '../../../core/utils/date-range';
import { PeriodPickerComponent } from './period-picker.component';
import { TRACE_ID_A, serverError } from '../../../core/utils/testing/traced-response';

const URL = '/api/settings/date-presets';

const PRESETS: DatePresetList = [
  { id: 'a', name: 'Everything this year', kind: 'fixed', from: '2026-01-01', to: '2026-12-31' },
  { id: 'b', name: null, kind: 'relative', unit: 'month', offset: 0, count: 1 },
];

describe('PeriodPickerComponent', () => {
  let fixture: ComponentFixture<PeriodPickerComponent>;
  let httpMock: HttpTestingController;
  let root: HTMLElement;
  let filter: FilterStore;

  beforeEach(() => {
    installMutationObserverMock();
    TestBed.configureTestingModule({
      imports: [PeriodPickerComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    filter = TestBed.inject(FilterStore);
    fixture = TestBed.createComponent(PeriodPickerComponent);
    root = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    vi.useRealTimers();
    fixture.destroy();
    httpMock.verify();
    vi.unstubAllGlobals();
  });

  async function loadPresets(presets: DatePresetList = PRESETS): Promise<void> {
    fixture.detectChanges();
    httpMock.expectOne(URL).flush(presets);
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function trigger(): HTMLButtonElement {
    return root.querySelector<HTMLButtonElement>('.period-picker__trigger') as HTMLButtonElement;
  }

  function input(which: 'from' | 'to'): HTMLInputElement {
    const inputs: NodeListOf<HTMLInputElement> = document.querySelectorAll('input[type="date"]');
    return inputs[which === 'from' ? 0 : 1];
  }

  /** Opens the panel and answers its rows: the presets, All dates and the link to the settings. */
  async function openPanel(): Promise<HTMLElement[]> {
    trigger().click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return Array.from(document.querySelectorAll<HTMLElement>('.period-panel__item'));
  }

  function type(el: HTMLInputElement, value: string): void {
    el.value = value;
    el.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  it('says the period on its trigger and opens a labelled panel', async () => {
    await loadPresets();
    expect(trigger().getAttribute('aria-label')).toBe(
      'Period, Everything this year, Jan 1, 2026 – Dec 31, 2026',
    );
    expect(document.querySelector('.period-panel')).toBeNull();
    await openPanel();
    expect(document.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Period');
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
  });

  it('applies the first preset once the presets have loaded', async () => {
    await loadPresets();
    expect(filter.range()).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(trigger().textContent).toContain('Everything this year');
    await openPanel();
    expect(input('from').value).toBe('2026-01-01');
  });

  it('does not overwrite a range that was set already', async () => {
    const range: DateRange = { from: '2025-01-01', to: null };
    filter.setRange(range);
    await loadPresets();
    expect(filter.range()).toEqual(range);
    expect(trigger().textContent).toContain('Custom range');
  });

  it('does not apply the first preset after the user interacted', async () => {
    fixture.detectChanges();
    await openPanel();
    type(input('from'), '2026-03-01');
    httpMock.expectOne(URL).flush(PRESETS);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(filter.range()).toEqual({ from: '2026-03-01', to: null });
  });

  it('shows the dates each preset resolves to today', async () => {
    await loadPresets();
    const items: HTMLElement[] = await openPanel();
    expect(items).toHaveLength(4);
    expect(items[0].textContent).toContain('Jan 1, 2026 – Dec 31, 2026');
    expect(items[1].textContent).toMatch(/ 1, \d{4} – /);
    expect(items[2].textContent).toContain('All dates');
  });

  it('sets the range when a preset is selected', async () => {
    await loadPresets();
    const items: HTMLElement[] = await openPanel();
    items[1].click();
    fixture.detectChanges();
    const range: DateRange | null = filter.range();
    expect(range?.from).toMatch(/-01$/);
    expect(trigger().textContent).toContain('Current month');
    expect(document.querySelector('.period-panel')).toBeNull();
  });

  it('switches to a custom range when a date is edited and treats a cleared input as open', async () => {
    await loadPresets();
    await openPanel();
    type(input('to'), '');
    expect(filter.range()).toEqual({ from: '2026-01-01', to: null });
    expect(trigger().textContent).toContain('Custom range');
    expect(input('from').max).toBe('');
  });

  it('never writes into a date field while the user types a year digit by digit', async () => {
    await loadPresets();
    await openPanel();
    const from: HTMLInputElement = input('from');
    // Chrome reports every digit of a year as a complete date. A write to `value` in between would
    // reset its segment typing, so each intermediate value must stay exactly as Chrome left it.
    const writes: string[] = [];
    const descriptor: PropertyDescriptor = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    ) as PropertyDescriptor;
    Object.defineProperty(from, 'value', {
      configurable: true,
      get: (): string => descriptor.get?.call(from) as string,
      set: (value: string): void => {
        writes.push(value);
        descriptor.set?.call(from, value);
      },
    });
    for (const value of ['0002-06-01', '0020-06-01', '0202-06-01', '2025-06-01']) {
      type(from, value);
    }
    await fixture.whenStable();
    fixture.detectChanges();
    // Only the test's own four writes — none from the component.
    expect(writes).toEqual(['0002-06-01', '0020-06-01', '0202-06-01', '2025-06-01']);
    expect(filter.range()).toEqual({ from: '2025-06-01', to: '2026-12-31' });
  });

  it('does not filter on a year that is still being typed', async () => {
    await loadPresets();
    await openPanel();
    type(input('to'), '0002-12-31');
    expect(filter.range()).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    type(input('to'), '2025-12-31');
    expect(filter.range()).toEqual({ from: '2026-01-01', to: '2025-12-31' });
    expect(input('from').max).toBe('2025-12-31');
  });

  it('fills both fields again when a preset is chosen after typing', async () => {
    await loadPresets();
    const items: HTMLElement[] = await openPanel();
    type(input('from'), '2020-01-01');
    items[0].click();
    fixture.detectChanges();
    await openPanel();
    expect(input('from').value).toBe('2026-01-01');
    expect(input('to').value).toBe('2026-12-31');
    expect(input('to').min).toBe('2026-01-01');
  });

  it('shows a typed range again when the panel is reopened', async () => {
    await loadPresets();
    await openPanel();
    type(input('from'), '2020-01-01');
    trigger().click();
    fixture.detectChanges();
    await openPanel();
    expect(input('from').value).toBe('2020-01-01');
  });

  it('sets the range to null for All dates', async () => {
    await loadPresets();
    const items: HTMLElement[] = await openPanel();
    items[2].click();
    fixture.detectChanges();
    expect(filter.range()).toBeNull();
    expect(trigger().textContent).toContain('All dates');
  });

  it('still offers All dates and shows an error when the presets failed to load', async () => {
    fixture.detectChanges();
    httpMock.expectOne(URL).flush(null, { status: 500, statusText: 'Server Error' });
    await fixture.whenStable();
    fixture.detectChanges();
    const items: HTMLElement[] = await openPanel();
    expect(items).toHaveLength(2);
    expect(document.querySelector('.period-panel__error')).not.toBeNull();
  });

  describe('stepping', () => {
    const MONTH_ONLY: DatePresetList = [PRESETS[1]];

    function stepButton(which: 'previous' | 'next'): HTMLButtonElement {
      const buttons: NodeListOf<HTMLButtonElement> = root.querySelectorAll('.period-picker__step');
      return buttons[which === 'previous' ? 0 : 1];
    }

    /** Loads the presets with "today" frozen to 4 October 2026. */
    async function loadAtFixedToday(): Promise<void> {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 9, 4));
      await loadPresets(MONTH_ONLY);
    }

    function unitRadio(value: string): HTMLInputElement {
      const radio: HTMLInputElement | null = document.querySelector(
        `.period-panel__segment input[value="${value}"]`,
      );
      if (!radio) throw new Error(`unit "${value}" not rendered`);
      return radio;
    }

    it('steps to the previous month and shows it in the fields', async () => {
      await loadAtFixedToday();
      stepButton('previous').click();
      fixture.detectChanges();
      await openPanel();
      expect(unitRadio('month').checked).toBe(true);
      expect(filter.range()).toEqual({ from: '2026-09-01', to: '2026-09-30' });
      expect(input('from').value).toBe('2026-09-01');
      expect(input('to').value).toBe('2026-09-30');
      expect(trigger().textContent).toContain('September 2026');
    });

    it('steps to the next month', async () => {
      await loadAtFixedToday();
      stepButton('next').click();
      fixture.detectChanges();
      expect(filter.range()).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    });

    it('uses the unit chosen in the select', async () => {
      await loadAtFixedToday();
      await openPanel();
      unitRadio('year').click();
      fixture.detectChanges();
      stepButton('previous').click();
      fixture.detectChanges();
      expect(filter.range()).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    });

    it('anchors on today after All dates', async () => {
      await loadAtFixedToday();
      const items: HTMLElement[] = await openPanel();
      items[1].click();
      fixture.detectChanges();
      stepButton('previous').click();
      fixture.detectChanges();
      expect(filter.range()).toEqual({ from: '2026-09-01', to: '2026-09-30' });
    });
  });

  it('shows the trace id under the load error', async () => {
    fixture.detectChanges();
    httpMock.expectOne(URL).flush(null, serverError(TRACE_ID_A));
    await openPanel();
    expect(document.querySelector('.period-panel__error')?.textContent).toContain(TRACE_ID_A);
  });
});
