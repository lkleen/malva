import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { TableViewId } from '@malva/shared/contracts/user-settings';
import { TRACE_ID_A, serverError } from '../../../core/utils/testing/traced-response';
import { DensityPickerComponent } from './density-picker.component';

@Component({
  imports: [DensityPickerComponent],
  template: `<app-density-picker [view]="view()" />`,
})
class HostComponent {
  readonly view = signal<TableViewId>('categories');
}

describe('DensityPickerComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let httpMock: HttpTestingController;

  function radios(): HTMLInputElement[] {
    const el: HTMLElement = fixture.nativeElement;
    return Array.from(el.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    httpMock.expectOne('/api/settings/table-densities').flush({ categories: 'compact' });
    fixture.detectChanges();
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('renders one radio per density in a labelled radiogroup', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBeTruthy();
    expect(radios().map((r: HTMLInputElement) => r.value)).toEqual([
      'extra-compact',
      'compact',
      'normal',
      'comfortable',
      'spacious',
    ]);
  });

  it('checks the current density of the view', () => {
    const checked: HTMLInputElement | undefined = radios().find((r: HTMLInputElement) => r.checked);
    expect(checked?.value).toBe('compact');
  });

  it('saves the chosen density for the view as the whole map', () => {
    const target: HTMLInputElement | undefined = radios().find(
      (r: HTMLInputElement) => r.value === 'spacious',
    );
    if (!target) throw new Error('spacious radio missing');
    target.click();

    const req = httpMock.expectOne('/api/settings/table-densities');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ categories: 'spacious' });
    req.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('says so when the choice was not saved', () => {
    radios()
      .find((r: HTMLInputElement) => r.value === 'spacious')
      ?.click();
    httpMock.expectOne('/api/settings/table-densities').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();

    const alert: string =
      (fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent ?? '';
    expect(alert).toContain('The table density was not saved.');
    expect(alert).toContain(TRACE_ID_A);
  });
});

describe('DensityPickerComponent without its settings', () => {
  it('says that the density could not be loaded', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const httpMock: HttpTestingController = TestBed.inject(HttpTestingController);
    const fixture: ComponentFixture<HostComponent> = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    httpMock.expectOne('/api/settings/table-densities').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();

    const alert: string =
      (fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent ?? '';
    expect(alert).toContain('Could not load your table density.');
    expect(alert).toContain(TRACE_ID_A);
  });
});
