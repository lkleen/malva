import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { TestRequest } from '@angular/common/http/testing';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { SelectionStore } from '../../../core/finance/selection.store';
import { FinanceStore } from '../../../core/finance/finance.store';
import { DockingController, provideDocking } from '../../../shared/docking/docking.controller';
import { bankConnection } from '../../bank-connections/bank-connections.fixture';
import { BankConnectionsService } from '../../bank-connections/bank-connections.service';
import { BankSyncs } from '../../bank-connections/bank-syncs.service';
import { ConnectionEditor } from '../../panels/connection-panel/connection-editor';
import { ACCOUNTS_LAYOUT } from '../accounts.layout';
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
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideDocking(ACCOUNTS_LAYOUT),
        ConnectionEditor,
        provideMe(),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    TestBed.inject(DockingController).narrow.set(true);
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
      expect(sections[1].textContent).toContain('User ID jane');
      expect(sections[1].textContent).toContain('Auto sync daily');
      expect(sections[1].querySelector('.account-group__chip--ok')).not.toBeNull();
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

      expect(el.querySelector('.account-group__chip')?.textContent?.trim()).toBe('Not up to date');
      expect(el.querySelector('.account-group__chip--ok')).toBeNull();
    });

    it('shows a notice for a paused connection', () => {
      reload(
        [account({ id: 1, bank_connection_id: 1 })],
        [bankConnection({ id: 1, paused_reason: 'pin-rejected' })],
      );

      expect(el.querySelector('.account-group__notice')?.textContent).toContain(
        'The bank rejected the login',
      );
      expect(el.querySelector('.account-group__chip--paused')).not.toBeNull();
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

  describe('connection actions', () => {
    beforeEach(() => installMutationObserverMock());

    afterEach(() => {
      TestBed.inject(Dialog).closeAll();
      vi.unstubAllGlobals();
    });

    function reload(connections: BankConnection[]): void {
      fixture.destroy();
      create();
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

    it('starts a sync and shows it running', async () => {
      reload([bankConnection({ id: 1 })]);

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
      httpMock.expectOne('/api/bank-connections').flush([
        bankConnection({
          id: 1,
          last_sync_at: new Date().toISOString(),
          last_sync_status: 'ok',
        }),
      ]);
      flushFinance([account({ id: 1, bank_connection_id: 1 })]);
      fixture.detectChanges();

      expect(el.querySelector('.account-group__chip--ok')).not.toBeNull();
      expect(button('Sync now').disabled).toBe(false);
    });

    it('asks for the PIN when none is stored', () => {
      reload([bankConnection({ id: 1, has_pin: false })]);
      button('Sync now').click();
      httpMock.expectNone('/api/bank-connections/1/sync');
      expect(TestBed.inject(BankSyncs).current()).toMatchObject({ start: true });
    });

    it('shows why "Sync now" failed', () => {
      reload([bankConnection({ id: 1 })]);

      button('Sync now').click();
      httpMock
        .expectOne('/api/bank-connections/1/sync')
        .flush({ error: 'fints-unavailable' }, { status: 409, statusText: 'Conflict' });
      fixture.detectChanges();

      expect(el.querySelector('[role="alert"]')?.textContent).toContain('no FinTS product ID');
    });

    it('renews the TAN from the paused notice', () => {
      reload([bankConnection({ id: 1, paused_reason: 'consent-expired' })]);
      button('Enter TAN').click();
      expect(TestBed.inject(BankSyncs).current()).toMatchObject({ start: true });
    });

    it.each([
      ['Connection', 'title'],
      ['Change PIN', 'pin'],
    ])('%s shows the connection in its panel', async (label, part) => {
      reload([bankConnection({ id: 1, paused_reason: 'pin-rejected' })]);
      button(label).click();
      await settle();
      expect(TestBed.inject(DockingController).narrowPanel()?.id).toBe('connection');
      expect(TestBed.inject(SelectionStore).connectionId()).toBe(1);
      expect(TestBed.inject(ConnectionEditor).focusRequest()).toBe(part);
    });

    it('chooses an account together with its connection', async () => {
      reload([bankConnection({ id: 1 })]);
      const selection: SelectionStore = TestBed.inject(SelectionStore);
      const name: HTMLButtonElement | null = el.querySelector('.account-card__name');
      expect(name?.getAttribute('aria-pressed')).toBe('false');
      name?.click();
      await settle();
      expect(selection.accountId()).toBe(1);
      expect(selection.connectionId()).toBe(1);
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
  });

  describe('roles', () => {
    function showConnections(): void {
      fixture.destroy();
      create();
      flushLoad(
        [account({ id: 1, type: null, bank_connection_id: 1 })],
        [
          bankConnection({ id: 1, bank_name: 'First', paused_reason: 'pin-rejected' }),
          bankConnection({ id: 2, bank_name: 'Second', paused_reason: 'tan-required' }),
        ],
      );
    }

    function labels(): (string | undefined)[] {
      return Array.from(el.querySelectorAll('.account-group button')).map(
        (found: Element): string | undefined => found.textContent?.trim(),
      );
    }

    it('shows a viewer the values only', () => {
      meStub().role.set('viewer');
      showConnections();

      expect(labels()).not.toContain('Sync now');
      expect(labels()).not.toContain('Change PIN');
      expect(labels()).not.toContain('Enter TAN');
      expect(labels()).toContain('Connection');
      expect(el.querySelector('select')).toBeNull();
      expect(el.querySelector('.account-card__type-value')?.textContent).toContain('Type not set');
    });

    it('lets an editor sync and set the account type, but not change the PIN', () => {
      meStub().role.set('editor');
      showConnections();

      expect(labels()).toContain('Sync now');
      expect(labels()).toContain('Enter TAN');
      expect(labels()).not.toContain('Change PIN');
      expect(el.querySelector('select')).not.toBeNull();
    });

    it('offers an owner the PIN too', () => {
      showConnections();

      expect(labels()).toContain('Change PIN');
    });
  });
});
