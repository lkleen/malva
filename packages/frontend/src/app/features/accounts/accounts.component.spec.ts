import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { TestRequest } from '@angular/common/http/testing';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import { account } from '../transactions/testing/transaction-fixture';
import { AccountsComponent } from './accounts.component';
import { TRACE_ID_A, TRACE_ID_B, serverError } from '../../core/utils/testing/traced-response';

function connection(overrides: Partial<BankConnection> = {}): BankConnection {
  return {
    id: 1,
    bank_code: '12345678',
    bank_name: 'Testbank',
    server_url: 'https://bank.test/fints',
    login_name: 'jane',
    customer_id: null,
    tan_method: '902',
    tan_medium: null,
    has_pin: true,
    sync_interval: 'daily',
    paused_reason: null,
    consent_valid_until: null,
    last_sync_at: null,
    last_sync_status: null,
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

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
    flushLoad([account({ id: 4, type: null, bank_connection_id: null })], []);
  });

  function flushLoad(accounts: AccountRow[], connections: BankConnection[]): void {
    httpMock.expectOne('/api/accounts').flush(accounts);
    httpMock.expectOne('/api/bank-connections').flush(connections);
    fixture.detectChanges();
  }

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

    flushLoad([account({ id: 4, type: 'checking', bank_connection_id: null })], []);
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

  describe('grouping by bank connection', () => {
    function reload(accounts: AccountRow[], connections: BankConnection[]): void {
      fixture.destroy();
      fixture = TestBed.createComponent(AccountsComponent);
      fixture.detectChanges();
      el = fixture.nativeElement;
      flushLoad(accounts, connections);
    }

    function sectionTitles(): string[] {
      return Array.from(el.querySelectorAll('.account-group__title')).map(
        (title: Element) => title.textContent?.trim() ?? '',
      );
    }

    it('shows no section headers without connections', () => {
      expect(el.querySelector('.account-group__header')).toBeNull();
      expect(el.querySelectorAll('.account-card').length).toBe(1);
    });

    it('groups cards per connection in API order, then the other accounts', () => {
      reload(
        [
          account({ id: 1, bank_connection_id: 2 }),
          account({ id: 2, bank_connection_id: null }),
          account({ id: 3, bank_connection_id: 1 }),
          account({ id: 4, bank_connection_id: 2 }),
        ],
        [
          connection({ id: 2, bank_name: 'Second Bank' }),
          connection({
            id: 1,
            bank_name: 'First Bank',
            last_sync_at: '2026-12-10T10:00:00Z',
            last_sync_status: 'ok',
          }),
        ],
      );

      expect(sectionTitles()).toEqual(['Second Bank', 'First Bank', 'Other accounts']);
      const sections: NodeListOf<HTMLElement> = el.querySelectorAll('.account-group');
      expect(
        Array.from(sections).map((s: HTMLElement) => s.querySelectorAll('.account-card').length),
      ).toEqual([2, 1, 1]);
      expect(sections[0].getAttribute('aria-labelledby')).toBe(sections[0].querySelector('h2')?.id);
      expect(sections[0].textContent).toContain('Never synced');
      expect(sections[1].textContent).toContain('User ID jane');
      expect(sections[1].textContent).toContain('Auto sync daily');
      expect(sections[1].querySelector('.account-group__chip--ok')).not.toBeNull();
    });

    it('shows a notice for a paused connection', () => {
      reload(
        [account({ id: 1, bank_connection_id: 1 })],
        [connection({ id: 1, paused_reason: 'pin-rejected' })],
      );

      expect(el.querySelector('.account-group__notice')?.textContent).toContain(
        'The bank rejected the PIN',
      );
      expect(el.querySelector('.account-group__chip--paused')).not.toBeNull();
    });

    it('shows the error state when the connections request fails', () => {
      fixture.destroy();
      fixture = TestBed.createComponent(AccountsComponent);
      fixture.detectChanges();
      el = fixture.nativeElement;
      httpMock.expectOne('/api/accounts').flush([]);
      httpMock
        .expectOne('/api/bank-connections')
        .flush({ error: 'boom' }, { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(el.querySelector('.status-text--error')).not.toBeNull();
    });
  });

  function failSave(traceId?: string): string {
    choose('loan');
    httpMock.expectOne('/api/accounts/4/type').flush('boom', serverError(traceId));
    fixture.detectChanges();
    return el.querySelector('[role="alert"]')?.textContent ?? '';
  }

  it('replaces the trace id with the one of a second failure', () => {
    expect(failSave(TRACE_ID_A)).toContain(TRACE_ID_A);
    const second: string = failSave(TRACE_ID_B);
    expect(second).toContain(TRACE_ID_B);
    expect(second).not.toContain(TRACE_ID_A);
  });

  it('shows no trace id line without a response header', () => {
    failSave();
    expect(el.querySelector('.trace-id')).toBeNull();
  });

  it('shows the trace id of the failed load request', () => {
    fixture.destroy();
    fixture = TestBed.createComponent(AccountsComponent);
    fixture.detectChanges();
    el = fixture.nativeElement;
    httpMock.expectOne('/api/accounts').flush([]);
    httpMock.expectOne('/api/bank-connections').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();
    expect(el.querySelector('.status-text--error')?.textContent).toContain(TRACE_ID_A);
  });
});
