import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { FullPageLoadService } from '../import/full-page-load.service';
import { of, throwError } from 'rxjs';
import {
  TRACE_ID_A,
  TRACE_ID_B,
  failedRequest,
  serverError,
} from '../../core/utils/testing/traced-response';
import { MeService } from '../../core/services/me.service';
import { SetupComponent } from './setup.component';

describe('SetupComponent', () => {
  let fixture: ComponentFixture<SetupComponent>;
  let httpMock: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;
  let refresh: ReturnType<typeof vi.fn>;
  let el: HTMLElement;

  beforeEach(() => {
    refresh = vi.fn(() => of({}));
    TestBed.configureTestingModule({
      imports: [SetupComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: MeService, useValue: { refresh, isLocal: signal(false) } },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    navigate = vi
      .spyOn(TestBed.inject(FullPageLoadService), 'load')
      .mockImplementation(() => undefined);
    fixture = TestBed.createComponent(SetupComponent);
    fixture.detectChanges();
    el = fixture.nativeElement;
    httpMock.expectOne('/api/user/database').flush({ database: null, allowedHosts: [] });
    fixture.detectChanges();
  });

  afterEach(() => httpMock.verify());

  function databaseSaved(): void {
    (fixture.componentInstance as unknown as { onDatabaseSaved(): void }).onDatabaseSaved();
  }

  it('offers the import step after the database was saved when it is available', () => {
    expect(el.querySelector('app-hibiscus-import')).toBeNull();
    databaseSaved();
    httpMock.expectOne('/api/import/status').flush({ available: true, reason: null });
    fixture.detectChanges();
    expect(el.querySelector('app-hibiscus-import')).not.toBeNull();
    expect(el.querySelector('app-database-form')).toBeNull();
    // The import component loads its own status and the allowed hosts.
    httpMock.expectOne('/api/import/status').flush({ available: true, reason: null });
    httpMock.expectOne('/api/user/database').flush({ database: null, allowedHosts: [] });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('finishes straight away when the import is not available', () => {
    databaseSaved();
    httpMock.expectOne('/api/import/status').flush({ available: false, reason: 'not-empty' });
    expect(refresh).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/en/overview');
    expect(el.querySelector('app-hibiscus-import')).toBeNull();
  });

  it('says that the import could not be prepared, and can be skipped, when the status check fails', () => {
    databaseSaved();
    httpMock.expectOne('/api/import/status').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();
    httpMock.expectOne('/api/import/status').flush('boom', serverError(TRACE_ID_B));
    httpMock.expectOne('/api/user/database').flush({ database: null, allowedHosts: [] });
    fixture.detectChanges();

    const alert: string = el.querySelector('[role="alert"]')?.textContent ?? '';
    expect(alert).toContain('The import could not be prepared.');
    expect(alert).toContain(TRACE_ID_B);
    expect(navigate).not.toHaveBeenCalled();
    el.querySelector<HTMLButtonElement>('.hibiscus-import__skip')?.click();
    expect(navigate).toHaveBeenCalledWith('/en/overview');
  });

  it('says so when the app cannot be opened after the setup', () => {
    refresh.mockReturnValue(throwError(() => failedRequest(TRACE_ID_A)));
    databaseSaved();
    httpMock.expectOne('/api/import/status').flush({ available: false, reason: 'not-empty' });
    fixture.detectChanges();

    const alert: string = el.querySelector('[role="alert"]')?.textContent ?? '';
    expect(alert).toContain('The setup is saved, but Malva could not be opened.');
    expect(alert).toContain(TRACE_ID_A);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('refreshes the user and goes to the overview when the user starts empty', () => {
    databaseSaved();
    httpMock.expectOne('/api/import/status').flush({ available: true, reason: null });
    fixture.detectChanges();
    httpMock.expectOne('/api/import/status').flush({ available: true, reason: null });
    httpMock.expectOne('/api/user/database').flush({ database: null, allowedHosts: [] });
    fixture.detectChanges();
    const skip = Array.from(el.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Start empty'),
    );
    skip?.click();
    expect(refresh).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/en/overview');
  });
});
