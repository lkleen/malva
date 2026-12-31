import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { Me } from '@malva/shared/contracts/user';
import type { MockInstance } from 'vitest';
import { MeService } from '../../core/services/me.service';
import { TRACE_ID_A, serverError } from '../../core/utils/testing/traced-response';
import { FullPageLoadService } from '../import/full-page-load.service';
import { AccessComponent } from './access.component';

const NEWCOMER: Me = {
  user: 'second@example.com',
  role: null,
  accessRequested: false,
  database: 'configured',
  dataSource: 'postgres',
};

describe('AccessComponent', () => {
  let fixture: ComponentFixture<AccessComponent>;
  let httpMock: HttpTestingController;
  let load: MockInstance;
  let el: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [AccessComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    load = vi
      .spyOn(TestBed.inject(FullPageLoadService), 'load')
      .mockImplementation(() => undefined);
  });

  afterEach(() => httpMock.verify());

  /** As after the route guard: the user is loaded. */
  function open(me: Me): void {
    TestBed.inject(MeService).load().subscribe();
    httpMock.expectOne('/api/me').flush(me);
    fixture = TestBed.createComponent(AccessComponent);
    fixture.detectChanges();
    el = fixture.nativeElement;
  }

  function button(): HTMLButtonElement | null {
    return el.querySelector<HTMLButtonElement>('button');
  }

  function click(): void {
    button()?.click();
    fixture.detectChanges();
  }

  function text(selector: string): string {
    return el.querySelector(selector)?.textContent ?? '';
  }

  it('names the signed-in user and offers to request access', () => {
    open(NEWCOMER);
    expect(text('.access__identity')).toContain('second@example.com');
    expect(text('h2')).toContain('No access yet');
    expect(button()?.textContent).toContain('Request access');
  });

  it('sends the request once and then waits for an owner', () => {
    open(NEWCOMER);
    click();
    click();
    httpMock.expectOne({ method: 'POST', url: '/api/access-request' }).flush(null);
    httpMock.expectOne('/api/me').flush({ ...NEWCOMER, accessRequested: true });
    fixture.detectChanges();
    expect(text('h2')).toContain('Requested, waiting for an owner');
    expect(button()?.textContent).toContain('Check again');
    expect(load).not.toHaveBeenCalled();
  });

  it('says so when a check finds nothing new', () => {
    open({ ...NEWCOMER, accessRequested: true });
    click();
    httpMock.expectOne('/api/me').flush({ ...NEWCOMER, accessRequested: true });
    fixture.detectChanges();
    expect(text('.access__result')).toContain('Nothing has changed yet.');
    expect(load).not.toHaveBeenCalled();
  });

  it('opens the app once a role is there', () => {
    open({ ...NEWCOMER, accessRequested: true });
    click();
    httpMock.expectOne('/api/me').flush({ ...NEWCOMER, role: 'viewer' });
    expect(load).toHaveBeenCalledWith('/en/overview');
  });

  it('says that an owner has to fix the database', () => {
    open({ ...NEWCOMER, role: 'editor', database: 'unconfigured' });
    expect(text('h2')).toContain('Database not available');
    expect(button()?.textContent).toContain('Check again');
  });

  it.each(['local', 'demo'] as const)('offers no request on a %s installation', (dataSource) => {
    open({ ...NEWCOMER, dataSource });
    expect(text('h2')).toContain('Single-user installation');
    expect(button()).toBeNull();
  });

  it('shows why the request was not sent, with its trace id', () => {
    open(NEWCOMER);
    click();
    httpMock.expectOne('/api/access-request').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();
    expect(text('[role="alert"]')).toContain('The request was not sent.');
    expect(text('[role="alert"]')).toContain(TRACE_ID_A);
    expect(button()?.getAttribute('aria-disabled')).toBe('false');
  });

  it('tells a sent request from a page that could not be updated', () => {
    open(NEWCOMER);
    click();
    httpMock.expectOne('/api/access-request').flush(null);
    httpMock.expectOne('/api/me').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();
    expect(text('[role="alert"]')).toContain('The request was sent');
    expect(text('[role="alert"]')).toContain(TRACE_ID_A);
  });

  it('shows why a check failed, with its trace id', () => {
    open({ ...NEWCOMER, accessRequested: true });
    click();
    httpMock.expectOne('/api/me').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();
    expect(text('[role="alert"]')).toContain('Your access could not be checked.');
    expect(text('[role="alert"]')).toContain(TRACE_ID_A);
  });
});
