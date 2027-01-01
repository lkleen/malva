import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { TestRequest } from '@angular/common/http/testing';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import { SelectionStore } from '../../../core/finance/selection.store';
import { FinanceStore } from '../../../core/finance/finance.store';
import { bankConnection } from '../../bank-connections/bank-connections.fixture';
import { BankConnectionsService } from '../../bank-connections/bank-connections.service';
import { account } from '../../transactions/testing/transaction-fixture';
import { AccountsListComponent } from './accounts-list.component';
import { TRACE_ID_A, TRACE_ID_B, serverError } from '../../../core/utils/testing/traced-response';
import { meStub, provideMe } from '../../panels/testing/me-stub';

describe('AccountsListComponent', () => {
  let fixture: ComponentFixture<AccountsListComponent>;
  let httpMock: HttpTestingController;
  let el: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [AccountsListComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideMe()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    create();
    flushLoad([account({ id: 4, type: null, bank_connection_id: null })], []);
  });

  /** The view around the list asks for the data. */
  function create(): void {
    TestBed.inject(FinanceStore).reload();
    TestBed.inject(BankConnectionsService).reload();
    fixture = TestBed.createComponent(AccountsListComponent);
    fixture.detectChanges();
    el = fixture.nativeElement;
  }

  /** The shared data: the page shows the accounts, the rest is for the other pages. */
  function flushFinance(accounts: AccountRow[]): void {
    httpMock.expectOne('/api/accounts').flush(accounts);
    httpMock.expectOne('/api/transactions').flush({ columns: [], rows: [] });
    httpMock.expectOne('/api/categories').flush([]);
  }

  function flushLoad(accounts: AccountRow[], connections: BankConnection[]): void {
    flushFinance(accounts);
    httpMock.expectOne('/api/bank-connections').flush(connections);
    fixture.detectChanges();
  }

  afterEach(() => {
    fixture.destroy();
    httpMock.verify();
  });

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

    flushFinance([account({ id: 4, type: 'checking', bank_connection_id: null })]);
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

  describe('grouping by bank connection', () => {
    function reload(accounts: AccountRow[], connections: BankConnection[]): void {
      fixture.destroy();
      create();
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
          bankConnection({ id: 2, bank_name: 'Second Bank' }),
          bankConnection({
            id: 1,
            bank_name: 'First Bank',
            last_sync_at: new Date().toISOString(),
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
      expect(sections[1].querySelector('.connection-status--ok')).not.toBeNull();
    });

    it('does not call an old sync up to date', () => {
      reload(
        [account({ id: 1, bank_connection_id: 1 })],
        [
          bankConnection({
            sync_interval: 'off',
            last_sync_at: '2026-01-01T10:00:00Z',
            last_sync_status: 'ok',
          }),
        ],
      );

      expect(el.querySelector('.connection-status')?.textContent?.trim()).toBe('Not up to date');
      expect(el.querySelector('.connection-status--ok')).toBeNull();
    });

    it('leads from the status to the connection, and offers nothing else about it', () => {
      reload(
        [account({ id: 1, bank_connection_id: 3 })],
        [bankConnection({ id: 3, paused_reason: 'tan-required' })],
      );

      const link: HTMLAnchorElement | null = el.querySelector('.account-group__header a');
      expect(link?.getAttribute('href')).toBe('/en/bank-connections?connection=3&panel=sync');
      expect(link?.textContent).toContain('Connection to Testbank');
      expect(link?.textContent).toContain('TAN needed');
      expect(link?.querySelector('.connection-status--urgent')).not.toBeNull();
      expect(el.querySelector('.account-group__header button')).toBeNull();
    });

    it('shows the error state when the connections request fails', () => {
      fixture.destroy();
      create();
      flushFinance([]);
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
    create();
    flushFinance([]);
    httpMock.expectOne('/api/bank-connections').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();
    expect(el.querySelector('.status-text--error')?.textContent).toContain(TRACE_ID_A);
  });

  function reload(connections: BankConnection[]): void {
    fixture.destroy();
    create();
    flushLoad([account({ id: 1, type: null, bank_connection_id: 1 })], connections);
  }

  it('chooses an account and leaves the chosen connection alone', () => {
    reload([bankConnection({ id: 1 })]);
    const selection: SelectionStore = TestBed.inject(SelectionStore);
    const name: HTMLButtonElement | null = el.querySelector('.account-card__name');
    expect(name?.getAttribute('aria-pressed')).toBe('false');
    name?.click();
    fixture.detectChanges();
    expect(selection.accountId()).toBe(1);
    expect(selection.connectionId()).toBeNull();
    expect(name?.getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps the list and says so when a later reload fails', () => {
    reload([bankConnection({ id: 1 })]);
    TestBed.inject(BankConnectionsService).reload();
    httpMock.expectOne('/api/bank-connections').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('may be outdated');
    expect(el.querySelectorAll('.account-card').length).toBe(1);
  });

  describe('roles', () => {
    it('shows a viewer the values only', () => {
      meStub().role.set('viewer');
      reload([bankConnection({ id: 1 })]);

      expect(el.querySelector('select')).toBeNull();
      expect(el.querySelector('.account-card__type-value')?.textContent).toContain('Type not set');
      expect(el.querySelector('.account-group__header a')).not.toBeNull();
    });

    it('lets an editor set the account type', () => {
      meStub().role.set('editor');
      reload([bankConnection({ id: 1 })]);
      expect(el.querySelector('select')).not.toBeNull();
    });
  });
});
