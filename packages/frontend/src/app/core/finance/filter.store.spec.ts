import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { DatePresetList } from '@malva/shared/contracts/user-settings';
import { DatePresetService } from '../services/date-preset.service';
import { FilterStore } from './filter.store';

const URL = '/api/settings/date-presets';

const PRESETS: DatePresetList = [
  { id: 'a', name: 'This year', kind: 'fixed', from: '2026-01-01', to: '2026-12-31' },
  { id: 'b', name: 'Month', kind: 'relative', unit: 'month', offset: 0, count: 1 },
  { id: 'c', name: 'Quarter', kind: 'relative', unit: 'quarter', offset: 0, count: 1 },
];

describe('FilterStore', () => {
  let httpMock: HttpTestingController;
  let filter: FilterStore;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 4));
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    filter = TestBed.inject(FilterStore);
  });

  afterEach(() => {
    httpMock.verify();
    vi.useRealTimers();
  });

  function loadPresets(): void {
    httpMock.expectOne(URL).flush(PRESETS);
  }

  /** Stores another preset list, like the settings page does. */
  function savePresets(presets: DatePresetList): void {
    TestBed.inject(DatePresetService).save(presets);
    httpMock.expectOne(URL).flush(null, { status: 204, statusText: 'No Content' });
  }

  it('starts on the first preset and is not ready before it is known', () => {
    expect(filter.periodReady()).toBe(false);
    expect(filter.range()).toBeNull();

    loadPresets();

    expect(filter.periodReady()).toBe(true);
    expect(filter.range()).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(filter.periodName()).toBe('This year');
    expect(filter.periodText()).toBe('2026-01-01 – 2026-12-31');
  });

  it('shows all dates when the presets cannot be loaded', () => {
    httpMock.expectOne(URL).flush(null, { status: 500, statusText: 'Server Error' });

    expect(filter.periodReady()).toBe(true);
    expect(filter.range()).toBeNull();
    expect(filter.periodName()).toBe('All dates');
  });

  it('keeps a range chosen before the presets arrived', () => {
    filter.setRange({ from: '2026-03-01', to: null });
    expect(filter.periodReady()).toBe(true);
    loadPresets();

    expect(filter.range()).toEqual({ from: '2026-03-01', to: null });
    expect(filter.periodName()).toBe('Custom range');
    expect(filter.periodDates()).toBe('from Mar 1, 2026');
    expect(filter.periodText()).toBe('2026-03-01 – …');
  });

  it('steps from the preset by its unit and keeps that unit', () => {
    loadPresets();
    filter.selectPreset(PRESETS[2]);
    expect(filter.stepUnit()).toBe('quarter');

    filter.step(-1);
    expect(filter.range()).toEqual({ from: '2026-07-01', to: '2026-09-30' });
    filter.step(-1);
    expect(filter.range()).toEqual({ from: '2026-04-01', to: '2026-06-30' });
    expect(filter.selectedPreset()).toBeNull();
  });

  it('follows the chosen preset when its definition is changed in the settings', () => {
    loadPresets();
    filter.selectPreset(PRESETS[1]);
    expect(filter.range()).toEqual({ from: '2026-10-01', to: '2026-10-31' });

    savePresets([
      PRESETS[0],
      { id: 'b', name: 'Month', kind: 'relative', unit: 'month', offset: -1, count: 1 },
    ]);

    expect(filter.range()).toEqual({ from: '2026-09-01', to: '2026-09-30' });
  });

  it('falls back to the first preset when the chosen one is deleted', () => {
    loadPresets();
    filter.selectPreset(PRESETS[1]);

    savePresets([PRESETS[0]]);

    expect(filter.selectedPreset()?.id).toBe('a');
    expect(filter.range()).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });

  it('names whole months, quarters and years', () => {
    loadPresets();
    const names: Record<string, string> = {
      '2026-11-01|2026-11-30': 'November 2026',
      '2026-10-01|2026-12-31': 'Q4 2026',
      '2025-01-01|2025-12-31': '2025',
      '2026-11-01|2026-11-29': 'Custom range',
      '2026-10-01|2026-11-30': 'Custom range',
    };
    for (const [dates, name] of Object.entries(names)) {
      const [from, to]: string[] = dates.split('|');
      filter.setRange({ from, to });
      expect(filter.periodName()).toBe(name);
    }
  });

  it('gives an unnamed fixed preset no name beside its dates', () => {
    httpMock
      .expectOne(URL)
      .flush([{ id: 'x', name: null, kind: 'fixed', from: '2026-01-01', to: '2026-12-23' }]);

    expect(filter.periodName()).toBeNull();
    expect(filter.periodDates()).toBe('Jan 1, 2026 – Dec 23, 2026');
  });
});
