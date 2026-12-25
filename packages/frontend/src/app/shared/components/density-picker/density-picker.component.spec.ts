import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { TableViewId } from '@malva/shared/contracts/user-settings';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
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

  function trigger(): HTMLButtonElement {
    const el: HTMLButtonElement | null = (fixture.nativeElement as HTMLElement).querySelector(
      'button',
    );
    if (!el) throw new Error('trigger not rendered');
    return el;
  }

  /** Opens the menu and answers its entries. */
  function open(): HTMLButtonElement[] {
    trigger().click();
    fixture.detectChanges();
    return Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
  }

  function choose(label: string): void {
    const option: HTMLButtonElement | undefined = open().find(
      (el: HTMLButtonElement) => el.textContent?.trim() === label,
    );
    if (!option) throw new Error(`option "${label}" not rendered`);
    option.click();
    fixture.detectChanges();
  }

  beforeEach(() => {
    installMutationObserverMock();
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
    fixture.destroy();
    httpMock.verify();
    vi.unstubAllGlobals();
  });

  it('names the current density and offers all of them, the current one checked', () => {
    expect(trigger().textContent?.trim()).toBe('Density: Compact');
    const options: HTMLButtonElement[] = open();
    expect(options.map((el: HTMLButtonElement) => el.textContent?.trim())).toEqual([
      'Extra compact',
      'Compact',
      'Normal',
      'Comfortable',
      'Spacious',
    ]);
    expect(options.map((el: HTMLButtonElement) => el.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
      'false',
      'false',
      'false',
    ]);
  });

  it('saves the chosen density for the view as the whole map', () => {
    choose('Spacious');

    const req = httpMock.expectOne('/api/settings/table-densities');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ categories: 'spacious' });
    req.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('says so when the choice was not saved', () => {
    choose('Spacious');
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
