import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Me, Role } from '@malva/shared/contracts/user';
import { MeService } from './me.service';

function meAs(role: Role | null): Me {
  return {
    user: 'lars',
    role,
    accessRequested: false,
    database: 'configured',
    dataSource: 'postgres',
  };
}

describe('MeService', () => {
  let service: MeService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(MeService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('grants nothing until the user is loaded', () => {
    expect(service.role()).toBeNull();
    expect(service.isOwner()).toBe(false);
    expect(service.canEdit()).toBe(false);
    expect(service.navigable()).toBe(true);
  });

  it.each([
    { role: 'owner', owner: true, edits: true, navigates: true },
    { role: 'editor', owner: false, edits: true, navigates: true },
    { role: 'viewer', owner: false, edits: false, navigates: true },
    { role: null, owner: false, edits: false, navigates: false },
  ] as const)('role $role', ({ role, owner, edits, navigates }) => {
    service.load().subscribe();
    httpMock.expectOne('/api/me').flush(meAs(role));
    expect(service.role()).toBe(role);
    expect(service.isOwner()).toBe(owner);
    expect(service.canEdit()).toBe(edits);
    expect(service.navigable()).toBe(navigates);
  });

  it('shares one revalidation, and asks again after it ended', () => {
    service.revalidate().subscribe();
    service.revalidate().subscribe();
    httpMock.expectOne('/api/me').flush(meAs('owner'));
    service.revalidate().subscribe();
    httpMock.expectOne('/api/me').flush(meAs('viewer'));
    expect(service.role()).toBe('viewer');
  });

  it('keeps the newer answer when an older one arrives late', () => {
    service.refresh().subscribe();
    service.refresh().subscribe();
    const [older, newer] = httpMock.match('/api/me');
    newer.flush(meAs('viewer'));
    older.flush(meAs('owner'));
    expect(service.role()).toBe('viewer');
  });

  it('does not let an answer from before undo "unconfigured"', () => {
    service.load().subscribe();
    httpMock.expectOne('/api/me').flush(meAs('owner'));
    service.refresh().subscribe();
    service.markUnconfigured();
    httpMock.expectOne('/api/me').flush(meAs('owner'));
    expect(service.me()?.database).toBe('unconfigured');
  });
});
