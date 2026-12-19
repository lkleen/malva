import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { TestRequest } from '@angular/common/http/testing';
import { account } from '../transactions/testing/transaction-fixture';
import { AccountsComponent } from './accounts.component';

describe('AccountsComponent', () => {
  let fixture: ComponentFixture<AccountsComponent>;
  let httpMock: HttpTestingController;
  let el: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [AccountsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AccountsComponent);
    fixture.detectChanges();
    el = fixture.nativeElement;
    httpMock.expectOne('/api/accounts').flush([account({ id: 4, type: null })]);
    fixture.detectChanges();
  });

  afterEach(() => httpMock.verify());

  function typeSelect(): HTMLSelectElement {
    const select: HTMLSelectElement | null = el.querySelector('.account-card__type');
    if (select === null) throw new Error('No account type select');
    return select;
  }

  function choose(value: string): void {
    typeSelect().value = value;
    typeSelect().dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  it('shows "not set" for an account without a type', () => {
    expect(typeSelect().value).toBe('');
  });

  it('saves the chosen type with the one it replaces, locking the select meanwhile', () => {
    choose('savings');

    const request: TestRequest = httpMock.expectOne('/api/accounts/4/type');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ expected: null, next: 'savings' });
    expect(typeSelect().disabled).toBe(true);

    request.flush(null, { status: 204, statusText: 'No Content' });
    fixture.detectChanges();
    expect(typeSelect().disabled).toBe(false);
    expect(typeSelect().value).toBe('savings');
  });

  it('puts the old value back and reloads when the type changed elsewhere', () => {
    choose('loan');

    httpMock
      .expectOne('/api/accounts/4/type')
      .flush({ error: 'conflict' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(typeSelect().value).toBe('');
    expect(el.querySelector('[role="alert"]')).not.toBeNull();

    httpMock.expectOne('/api/accounts').flush([account({ id: 4, type: 'checking' })]);
    fixture.detectChanges();
    expect(typeSelect().value).toBe('checking');
  });

  it('puts the old value back and says so when saving fails', () => {
    choose('loan');

    httpMock
      .expectOne('/api/accounts/4/type')
      .flush({ error: 'boom' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(typeSelect().value).toBe('');
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
  });
});
