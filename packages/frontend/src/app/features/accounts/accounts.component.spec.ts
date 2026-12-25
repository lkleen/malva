import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { TestRequest } from '@angular/common/http/testing';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import { installMutationObserverMock } from '../../core/utils/testing/mutation-observer-mock';
import { MeService } from '../../core/services/me.service';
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
    httpMock.expectOne('/api/settings/date-presets').flush([]);
    el = fixture.nativeElement;
    flushLoad([account({ id: 4, type: null, bank_connection_id: null })], []);
  });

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
        'The bank rejected the login',
      );
      expect(el.querySelector('.account-group__chip--paused')).not.toBeNull();
    });

    it('shows the error state when the connections request fails', () => {
      fixture.destroy();
      fixture = TestBed.createComponent(AccountsComponent);
      fixture.detectChanges();
      el = fixture.nativeElement;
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
    fixture = TestBed.createComponent(AccountsComponent);
    fixture.detectChanges();
    el = fixture.nativeElement;
    flushFinance([]);
    httpMock.expectOne('/api/bank-connections').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();
    expect(el.querySelector('.status-text--error')?.textContent).toContain(TRACE_ID_A);
  });

  describe('connection actions', () => {
    beforeEach(() => installMutationObserverMock());

    afterEach(() => {
      TestBed.inject(Dialog).closeAll();
      vi.unstubAllGlobals();
    });

    function reload(connections: BankConnection[]): void {
      fixture.destroy();
      fixture = TestBed.createComponent(AccountsComponent);
      fixture.detectChanges();
      el = fixture.nativeElement;
      flushLoad([account({ id: 1, bank_connection_id: 1 })], connections);
    }

    async function settle(): Promise<void> {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve, 20));
      fixture.detectChanges();
    }

    function button(label: string, root: ParentNode = el): HTMLButtonElement {
      const found: HTMLButtonElement | undefined = Array.from(
        root.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b: HTMLButtonElement) => b.textContent?.trim() === label);
      if (!found) throw new Error(`button "${label}" not rendered`);
      return found;
    }

    it('offers "Add bank connection" and opens the wizard', async () => {
      button('Add bank connection').click();
      await settle();

      expect(document.querySelector('app-setup-wizard')).not.toBeNull();
      httpMock.expectOne('/api/accounts').flush([]);
    });

    it('hides "Add bank connection" in demo mode', () => {
      TestBed.inject(MeService).refresh().subscribe();
      httpMock
        .expectOne('/api/me')
        .flush({ user: 'demo', database: 'configured', dataSource: 'demo' });
      fixture.detectChanges();

      expect(el.textContent).not.toContain('Add bank connection');
    });

    it('starts a sync and shows it running', async () => {
      reload([connection({ id: 1 })]);

      button('Sync now').click();
      fixture.detectChanges();
      const start: TestRequest = httpMock.expectOne('/api/bank-connections/1/sync');
      expect(start.request.method).toBe('POST');
      expect(start.request.body).toEqual({});
      start.flush({ run_id: 7 }, { status: 202, statusText: 'Accepted' });
      fixture.detectChanges();

      expect(el.querySelector('.account-group__chip--syncing')).not.toBeNull();
      expect(button('Sync now').disabled).toBe(true);
      await settle();
      httpMock
        .expectOne('/api/bank-connections/1/sync')
        .flush({ running: false, run_id: 7, challenge: null });
      httpMock
        .expectOne('/api/bank-connections')
        .flush([connection({ id: 1, last_sync_status: 'ok' })]);
      flushFinance([account({ id: 1, bank_connection_id: 1 })]);
      fixture.detectChanges();

      expect(el.querySelector('.account-group__chip--ok')).not.toBeNull();
      expect(button('Sync now').disabled).toBe(false);
    });

    it('opens the TAN dialog when a followed sync asks for a TAN', async () => {
      reload([connection({ id: 1 })]);

      button('Sync now').click();
      httpMock
        .expectOne('/api/bank-connections/1/sync')
        .flush({ run_id: 7 }, { status: 202, statusText: 'Accepted' });
      await settle();
      httpMock.expectOne('/api/bank-connections/1/sync').flush({
        running: true,
        run_id: 7,
        challenge: { kind: 'decoupled', message: null, image: null },
      });
      await settle();

      expect(document.querySelector('app-tan-dialog')?.textContent).toContain('I approved it');
    });

    it('asks for the PIN in the TAN dialog when none is stored', async () => {
      reload([connection({ id: 1, has_pin: false })]);

      button('Sync now').click();
      await settle();

      httpMock.expectNone('/api/bank-connections/1/sync');
      expect(document.querySelector('app-tan-dialog #tan-dialog-pin')).not.toBeNull();
    });

    it('shows why "Sync now" failed', () => {
      reload([connection({ id: 1 })]);

      button('Sync now').click();
      httpMock
        .expectOne('/api/bank-connections/1/sync')
        .flush({ error: 'fints-unavailable' }, { status: 409, statusText: 'Conflict' });
      fixture.detectChanges();

      expect(el.querySelector('[role="alert"]')?.textContent).toContain('no FinTS product ID');
    });

    it('renews the TAN from the paused notice', async () => {
      reload([connection({ id: 1, paused_reason: 'consent-expired' })]);

      button('Enter TAN').click();
      await settle();

      expect(document.querySelector('app-tan-dialog')).not.toBeNull();
      httpMock
        .expectOne('/api/bank-connections/1/sync')
        .flush({ run_id: 8 }, { status: 202, statusText: 'Accepted' });
      await settle();
      httpMock
        .expectOne('/api/bank-connections/1/sync')
        .flush({ running: false, run_id: 8, challenge: null });
      httpMock.expectOne('/api/bank-connections').flush([connection({ id: 1 })]);
      flushFinance([account({ id: 1, bank_connection_id: 1 })]);
    });

    it('opens the settings from the menu and reloads when they close', async () => {
      reload([connection({ id: 1 })]);

      el.querySelector<HTMLButtonElement>('[aria-label="More actions for Testbank"]')?.click();
      await settle();
      button('Settings', document).click();
      await settle();

      expect(document.querySelector('app-connection-settings')).not.toBeNull();
      httpMock.expectOne('/api/bank-connections/1/tan-methods').flush([]);
      httpMock.expectOne('/api/accounts').flush([]);
      httpMock.expectOne('/api/bank-connections/1/runs').flush([]);
      await settle();

      button('Close', document).click();
      await settle();
      flushLoad([account({ id: 1, bank_connection_id: null })], []);
    });
  });
});
