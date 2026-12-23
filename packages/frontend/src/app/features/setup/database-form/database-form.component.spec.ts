import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { MeService } from '../../../core/services/me.service';
import { TRACE_ID_A, TRACE_ID_B, serverError } from '../../../core/utils/testing/traced-response';
import { DatabaseFormComponent } from './database-form.component';

describe('DatabaseFormComponent failures', () => {
  let fixture: ComponentFixture<DatabaseFormComponent>;
  let httpMock: HttpTestingController;
  let el: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [DatabaseFormComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MeService, useValue: { refresh: () => of({}), isLocal: signal(false) } },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(DatabaseFormComponent);
    fixture.detectChanges();
    el = fixture.nativeElement;
  });

  afterEach(() => httpMock.verify());

  function load(): void {
    httpMock.expectOne('/api/user/database').flush({
      database: { host: 'db', port: 5432, name: 'malva', user: 'u', passwordSet: true },
      allowedHosts: ['db'],
    });
    fixture.detectChanges();
  }

  function click(label: string): void {
    const found: HTMLButtonElement | undefined = Array.from(el.querySelectorAll('button')).find(
      (b: HTMLButtonElement) => b.textContent?.trim() === label,
    );
    if (!found) throw new Error(`no button ${label}`);
    found.click();
    fixture.detectChanges();
  }

  function dangerTexts(): string[] {
    return Array.from(el.querySelectorAll('.app-form__notice--danger')).map(
      (notice: Element) => notice.textContent ?? '',
    );
  }

  it('shows the trace id under the load error', () => {
    httpMock.expectOne('/api/user/database').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();
    expect(dangerTexts()).toEqual([expect.stringContaining(TRACE_ID_A)]);
  });

  it('shows the trace id of the latest failed test, and none without a header', () => {
    load();
    const test = (traceId?: string): void => {
      click('Test connection');
      httpMock.expectOne('/api/user/database/test').flush('boom', serverError(traceId));
      fixture.detectChanges();
    };

    test(TRACE_ID_A);
    expect(dangerTexts()).toEqual([expect.stringContaining(TRACE_ID_A)]);
    test(TRACE_ID_B);
    expect(dangerTexts()).toEqual([expect.stringContaining(TRACE_ID_B)]);
    expect(el.textContent).not.toContain(TRACE_ID_A);
    test();
    expect(dangerTexts()).toHaveLength(1);
    expect(el.querySelector('.trace-id')).toBeNull();
  });

  it('shows the trace id once when a save is refused with a test result', () => {
    load();
    click('Save');
    httpMock
      .expectOne('/api/user/database')
      .flush(
        { ok: false, schema: null, error: 'refused' },
        { ...serverError(TRACE_ID_A), status: 400, statusText: 'Bad Request' },
      );
    fixture.detectChanges();
    expect(dangerTexts()).toHaveLength(2);
    expect(el.querySelectorAll('.trace-id')).toHaveLength(1);
    expect(dangerTexts()[1]).toContain(TRACE_ID_A);
  });

  it('says that the settings were saved when only the page could not be updated', () => {
    load();
    click('Save');
    httpMock.expectOne({ method: 'PUT', url: '/api/user/database' }).flush(null);
    httpMock
      .expectOne({ method: 'GET', url: '/api/user/database' })
      .flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();

    expect(dangerTexts()).toEqual([
      expect.stringContaining(
        'The database settings were saved, but this page could not be updated.',
      ),
    ]);
    expect(dangerTexts()[0]).toContain(TRACE_ID_A);
  });
});
