import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { DatePresetList } from '@malva/shared/contracts/user-settings';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { DateRange } from '../../../core/utils/date-range';
import { DateRangeFilterComponent } from './date-range-filter.component';
import { TRACE_ID_A, serverError } from '../../../core/utils/testing/traced-response';

const URL = '/api/settings/date-presets';

const PRESETS: DatePresetList = [
  { id: 'a', name: 'Everything this year', kind: 'fixed', from: '2026-01-01', to: '2026-12-31' },
  { id: 'b', name: null, kind: 'relative', unit: 'month', offset: 0, count: 1 },
];

describe('DateRangeFilterComponent', () => {
  let fixture: ComponentFixture<DateRangeFilterComponent>;
  let httpMock: HttpTestingController;
  let root: HTMLElement;

  beforeEach(() => {
    installMutationObserverMock();
    TestBed.configureTestingModule({
      imports: [DateRangeFilterComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(DateRangeFilterComponent);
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
    return root.querySelector<HTMLButtonElement>(
      '.date-range-filter__trigger',
    ) as HTMLButtonElement;
  }

  function input(which: 'from' | 'to'): HTMLInputElement {
    const inputs: NodeListOf<HTMLInputElement> = root.querySelectorAll('input[type="date"]');
    return inputs[which === 'from' ? 0 : 1];
  }

  async function openMenu(): Promise<HTMLButtonElement[]> {
    trigger().click();
    fixture.detectChanges();
    await fixture.whenStable();
    return Array.from(document.querySelectorAll<HTMLButtonElement>('.date-range-filter__item'));
  }

  function type(el: HTMLInputElement, value: string): void {
    el.value = value;
    el.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  it('renders preset, range and step as ribbon groups with visually hidden field labels', async () => {
    await loadPresets();
    const groups: Element[] = Array.from(root.querySelectorAll('app-ribbon-group'));
    expect(
      groups.map(
        (group: Element): string =>
          group.querySelector('.ribbon-group__caption')?.textContent?.trim() ?? '',
      ),
    ).toEqual(['Preset', 'Range', 'Step']);
    expect(groups.every((group: Element): boolean => group.parentElement === root)).toBe(true);
    expect(groups[1].querySelectorAll('input[type="date"]').length).toBe(2);
    const labels: Element[] = Array.from(root.querySelectorAll('label'));
    expect(labels.map((label: Element): string => label.textContent?.trim() ?? '')).toEqual([
      'Period',
      'From',
      'To',
      'Step',
    ]);
    expect(
      labels.every((label: Element): boolean => label.classList.contains('visually-hidden')),
    ).toBe(true);
  });

  it('applies the first preset once the presets have loaded', async () => {
    await loadPresets();
    expect(fixture.componentInstance.range()).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(trigger().textContent).toContain('Everything this year');
    expect(input('from').value).toBe('2026-01-01');
  });

  it('does not overwrite a range the parent set', async () => {
    const range: DateRange = { from: '2025-01-01', to: null };
    fixture.componentRef.setInput('range', range);
    await loadPresets();
    expect(fixture.componentInstance.range()).toEqual(range);
    expect(trigger().textContent).toContain('Custom range');
  });

  it('does not apply the first preset after the user interacted', async () => {
    fixture.detectChanges();
    type(input('from'), '2026-03-01');
    httpMock.expectOne(URL).flush(PRESETS);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.range()).toEqual({ from: '2026-03-01', to: null });
  });

  it('shows the dates each preset resolves to today in the menu', async () => {
    await loadPresets();
    const items: HTMLButtonElement[] = await openMenu();
    expect(items).toHaveLength(3);
    expect(items[0].textContent).toContain('2026-01-01 – 2026-12-31');
    expect(items[1].textContent).toMatch(/\d{4}-\d{2}-01 – \d{4}-\d{2}-\d{2}/);
    expect(items[2].textContent).toContain('All dates');
  });

  it('sets the range when a preset is selected', async () => {
    await loadPresets();
    const items: HTMLButtonElement[] = await openMenu();
    items[1].click();
    fixture.detectChanges();
    const range: DateRange | null = fixture.componentInstance.range();
    expect(range?.from).toMatch(/-01$/);
    expect(trigger().textContent).toContain('Current month');
  });

  it('switches to a custom range when a date is edited and treats a cleared input as open', async () => {
    await loadPresets();
    type(input('to'), '');
    expect(fixture.componentInstance.range()).toEqual({ from: '2026-01-01', to: null });
    expect(trigger().textContent).toContain('Custom range');
    expect(input('from').max).toBe('');
  });

  it('never writes into a date field while the user types a year digit by digit', async () => {
    await loadPresets();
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
    expect(fixture.componentInstance.range()).toEqual({ from: '2025-06-01', to: '2026-12-31' });
  });

  it('does not filter on a year that is still being typed', async () => {
    await loadPresets();
    type(input('to'), '0002-12-31');
    expect(fixture.componentInstance.range()).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    type(input('to'), '2025-12-31');
    expect(fixture.componentInstance.range()).toEqual({ from: '2026-01-01', to: '2025-12-31' });
    expect(input('from').max).toBe('2025-12-31');
  });

  it('fills both fields again when a preset is chosen after typing', async () => {
    await loadPresets();
    type(input('from'), '2020-01-01');
    const items: HTMLButtonElement[] = await openMenu();
    items[0].click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(input('from').value).toBe('2026-01-01');
    expect(input('to').value).toBe('2026-12-31');
    expect(input('to').min).toBe('2026-01-01');
  });

  it('sets the range to null for All dates', async () => {
    await loadPresets();
    const items: HTMLButtonElement[] = await openMenu();
    items[2].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.range()).toBeNull();
    expect(trigger().textContent).toContain('All dates');
  });

  it('still offers All dates and shows an error when the presets failed to load', async () => {
    fixture.detectChanges();
    httpMock.expectOne(URL).flush(null, { status: 500, statusText: 'Server Error' });
    await fixture.whenStable();
    fixture.detectChanges();
    const items: HTMLButtonElement[] = await openMenu();
    expect(items).toHaveLength(1);
    expect(document.querySelector('.date-range-filter__error')).not.toBeNull();
  });

  describe('stepping', () => {
    const MONTH_ONLY: DatePresetList = [PRESETS[1]];

    function stepButton(which: 'previous' | 'next'): HTMLButtonElement {
      const buttons: NodeListOf<HTMLButtonElement> = root.querySelectorAll(
        '.date-range-filter__step-button',
      );
      return buttons[which === 'previous' ? 0 : 1];
    }

    /** Loads the presets, then freezes "today" and re-applies the first preset under it. */
    async function loadAtFixedToday(): Promise<void> {
      await loadPresets(MONTH_ONLY);
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 9, 4));
      const items: HTMLButtonElement[] = await openMenu();
      items[0].click();
      fixture.detectChanges();
    }

    function stepSelect(): HTMLSelectElement {
      return root.querySelector<HTMLSelectElement>('select') as HTMLSelectElement;
    }

    it('steps to the previous month and shows it in the fields', async () => {
      await loadAtFixedToday();
      expect(stepSelect().value).toBe('month');
      stepButton('previous').click();
      fixture.detectChanges();
      expect(fixture.componentInstance.range()).toEqual({ from: '2026-09-01', to: '2026-09-30' });
      expect(input('from').value).toBe('2026-09-01');
      expect(input('to').value).toBe('2026-09-30');
      expect(trigger().textContent).toContain('Custom range');
    });

    it('steps to the next month', async () => {
      await loadAtFixedToday();
      stepButton('next').click();
      fixture.detectChanges();
      expect(fixture.componentInstance.range()).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    });

    it('uses the unit chosen in the select', async () => {
      await loadAtFixedToday();
      stepSelect().value = 'year';
      stepSelect().dispatchEvent(new Event('change'));
      fixture.detectChanges();
      stepButton('previous').click();
      fixture.detectChanges();
      expect(fixture.componentInstance.range()).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    });

    it('anchors on today after All dates', async () => {
      await loadAtFixedToday();
      const items: HTMLButtonElement[] = await openMenu();
      items[1].click();
      fixture.detectChanges();
      stepButton('previous').click();
      fixture.detectChanges();
      expect(fixture.componentInstance.range()).toEqual({ from: '2026-09-01', to: '2026-09-30' });
    });
  });

  it('shows the trace id under the load error', async () => {
    fixture.detectChanges();
    httpMock.expectOne(URL).flush(null, serverError(TRACE_ID_A));
    await openMenu();
    expect(document.querySelector('.date-range-filter__error')?.textContent).toContain(TRACE_ID_A);
  });
});
