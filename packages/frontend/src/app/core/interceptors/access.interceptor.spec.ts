import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import type { Me } from '@malva/shared/contracts/user';
import type { MockInstance } from 'vitest';
import { MeService } from '../services/me.service';
import { accessInterceptor } from './access.interceptor';

const OWNER: Me = {
  user: 'lars',
  role: 'owner',
  accessRequested: false,
  database: 'configured',
  dataSource: 'postgres',
};

describe('accessInterceptor', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let me: MeService;
  let navigate: MockInstance;
  let url: MockInstance;
  let failures: number;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([accessInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
    me = TestBed.inject(MeService);
    const router: Router = TestBed.inject(Router);
    navigate = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    url = vi.spyOn(router, 'url', 'get').mockReturnValue('/en/accounts');
    failures = 0;
  });

  afterEach(() => httpMock.verify());

  function loadAs(value: Me): void {
    me.load().subscribe();
    httpMock.expectOne('/api/me').flush(value);
  }

  function fail(status: number, error: string, path = '/api/accounts'): void {
    http.get(path).subscribe({ error: () => (failures += 1) });
    httpMock.expectOne(path).flush({ error }, { status, statusText: 'Refused' });
  }

  it('sends the owner to the setup when the database is not configured', () => {
    loadAs(OWNER);
    fail(409, 'database-not-configured');
    expect(me.me()?.database).toBe('unconfigured');
    expect(navigate).toHaveBeenCalledWith('/en/setup');
    expect(failures).toBe(1);
  });

  it('sends everyone else to the access page then', () => {
    loadAs({ ...OWNER, role: 'editor' });
    fail(409, 'database-not-configured');
    expect(navigate).toHaveBeenLastCalledWith('/en/access');
  });

  it('reloads the user once for failures that come together, then opens the access page', () => {
    loadAs(OWNER);
    fail(403, 'access-required');
    fail(403, 'access-required', '/api/categories');
    expect(failures).toBe(2);
    expect(navigate).not.toHaveBeenCalled();
    httpMock.expectOne('/api/me').flush({ ...OWNER, role: null });
    expect(me.role()).toBeNull();
    expect(navigate).toHaveBeenLastCalledWith('/en/access');
  });

  it('stays when the reloaded user still has a role', () => {
    loadAs(OWNER);
    fail(403, 'access-required');
    httpMock.expectOne('/api/me').flush(OWNER);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('reloads the user on role-not-sufficient and lets the failure through', () => {
    loadAs(OWNER);
    fail(403, 'role-not-sufficient');
    httpMock.expectOne('/api/me').flush({ ...OWNER, role: 'viewer' });
    expect(me.canEdit()).toBe(false);
    expect(failures).toBe(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not ask again when /api/me itself fails', () => {
    fail(403, 'access-required', '/api/me');
    httpMock.expectNone('/api/me');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not loop when the reload is refused too', () => {
    loadAs(OWNER);
    fail(403, 'access-required');
    httpMock
      .expectOne('/api/me')
      .flush({ error: 'access-required' }, { status: 403, statusText: 'Refused' });
    httpMock.expectNone('/api/me');
  });

  it('never leaves the About page', () => {
    url.mockReturnValue('/de/about/release-notes');
    loadAs({ ...OWNER, role: 'viewer' });
    fail(409, 'database-not-configured');
    fail(403, 'access-required');
    httpMock.expectOne('/api/me').flush({ ...OWNER, role: null });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('leaves other failures alone', () => {
    fail(500, 'boom');
    expect(navigate).not.toHaveBeenCalled();
    expect(failures).toBe(1);
  });
});
