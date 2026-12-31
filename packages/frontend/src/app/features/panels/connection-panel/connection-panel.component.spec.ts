import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { BankConnection, TanMethodOption } from '@malva/shared/contracts/bank-connections';
import { provideRouter } from '@angular/router';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { account } from '../../transactions/testing/transaction-fixture';
import { FinanceStore } from '../../../core/finance/finance.store';
import { SelectionStore } from '../../../core/finance/selection.store';
import { DockingController, provideDocking } from '../../../shared/docking/docking.controller';
import { ACCOUNTS_LAYOUT } from '../../accounts/accounts.layout';
import {
  bankAccountProposal,
  bankConnection,
  syncState,
} from '../../bank-connections/bank-connections.fixture';
import { BankConnectionsService } from '../../bank-connections/bank-connections.service';
import { ConnectionEditor } from './connection-editor';
import { ConnectionPanelComponent } from './connection-panel.component';
import { meStub, provideMe } from '../testing/me-stub';

const METHODS: TanMethodOption[] = [
  {
    id: '902',
    name: 'photoTAN',
    decoupled: false,
    media: [],
    media_required: false,
    supported: true,
  },
  {
    id: '920',
    name: 'pushTAN',
    decoupled: true,
    media: ['Phone'],
    media_required: true,
    supported: true,
  },
];

const RUN = {
  id: 1,
  bank_connection_id: 2,
  trigger: 'manual',
  started_at: '2026-12-19T06:02:00Z',
  ended_at: '2026-12-19T06:03:00Z',
  status: 'failed',
  new_count: 0,
  error_code: 'bank-unreachable',
};

describe('ConnectionPanelComponent', () => {
  let httpMock: HttpTestingController;
  let fixture: ComponentFixture<ConnectionPanelComponent>;
  let editor: ConnectionEditor;
  let selection: SelectionStore;

  beforeEach(() => {
    installMutationObserverMock();
    TestBed.configureTestingModule({
      imports: [ConnectionPanelComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideDocking(ACCOUNTS_LAYOUT),
        ConnectionEditor,
        provideMe(),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    editor = TestBed.inject(ConnectionEditor);
    selection = TestBed.inject(SelectionStore);
    TestBed.inject(DockingController).narrow.set(true);
    fixture = TestBed.createComponent(ConnectionPanelComponent);
    document.body.append(fixture.nativeElement as HTMLElement);
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  async function settle(): Promise<void> {
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve, 20));
    TestBed.tick();
  }

  function answerAccounts(id: number | null = 2): void {
    httpMock
      .expectOne('/api/accounts')
      .flush([
        account({ id: 4, label: 'Giro', bank_connection_id: id }),
        account({ id: 5, label: 'Old', bank_connection_id: null }),
      ]);
    httpMock.expectOne('/api/transactions').flush({ columns: [], rows: [] });
    httpMock.expectOne('/api/categories').flush([]);
  }

  function answerForm(id: number): void {
    httpMock.expectOne(`/api/bank-connections/${id}/tan-methods`).flush(METHODS);
    httpMock.expectOne(`/api/bank-connections/${id}/runs`).flush([RUN]);
  }

  async function open(...connections: BankConnection[]): Promise<void> {
    TestBed.inject(FinanceStore).refresh();
    answerAccounts(connections[0].id);
    TestBed.inject(BankConnectionsService).reload();
    httpMock.expectOne('/api/bank-connections').flush(connections);
    await editor.select(connections[0].id);
    await settle();
    answerForm(connections[0].id);
    await settle();
  }

  function dialog(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function button(label: string): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(
      dialog().querySelectorAll<HTMLButtonElement>('button'),
    ).find((el: HTMLButtonElement) => el.textContent?.trim() === label);
    if (!found) throw new Error(`button "${label}" not rendered`);
    return found;
  }

  function intervals(): HTMLInputElement[] {
    return Array.from(
      dialog().querySelectorAll<HTMLInputElement>('input[name="connection-settings-interval"]'),
    );
  }

  async function click(el: HTMLElement): Promise<void> {
    el.click();
    await settle();
  }

  it('shows the login, the linked accounts and the recent syncs', async () => {
    await open(bankConnection({ id: 2 }));

    const text: string = dialog().textContent ?? '';
    expect(text).toContain('jane');
    expect(text).toContain('PIN stored encrypted');
    expect(text).toContain('Giro');
    expect(text).not.toContain('Old');
    expect(text).toContain('The bank’s server did not answer');
  });

  it('saves the interval with the values it replaces', async () => {
    await open(bankConnection({ id: 2, sync_interval: 'daily' }));

    await click(intervals()[3]);
    await click(button('Save'));

    const save: TestRequest = httpMock.expectOne('/api/bank-connections/2/settings');
    expect(save.request.method).toBe('PUT');
    expect(save.request.body).toEqual({
      expected: { sync_interval: 'daily', tan_method: '902', tan_medium: null },
      next: { sync_interval: 'weekly', tan_method: '902', tan_medium: null },
    });
    save.flush(bankConnection({ id: 2, sync_interval: 'weekly' }));
    await settle();
    expect(dialog().textContent).toContain('Saved.');
    expect(button('Save').disabled).toBe(true);
  });

  it('reloads the stored settings after a conflict', async () => {
    await open(bankConnection({ id: 2, sync_interval: 'daily' }));

    await click(intervals()[3]);
    await click(button('Save'));
    httpMock
      .expectOne('/api/bank-connections/2/settings')
      .flush({ error: 'conflict' }, { status: 409, statusText: 'Conflict' });
    await settle();
    httpMock
      .expectOne('/api/bank-connections')
      .flush([bankConnection({ id: 2, sync_interval: '6h' })]);
    await settle();

    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('changed elsewhere');
    expect(intervals().map((radio) => radio.checked)).toEqual([false, true, false, false]);
    expect(button('Save').disabled).toBe(true);
  });

  it('offers only "off" without a stored PIN', async () => {
    await open(bankConnection({ id: 2, has_pin: false, sync_interval: 'off' }));

    expect(intervals().map((radio) => radio.disabled)).toEqual([false, true, true, true]);
    expect(dialog().textContent).toContain('No PIN stored');
  });

  it('stores a new PIN and clears the field', async () => {
    await open(bankConnection({ id: 2, has_pin: false, sync_interval: 'off' }));

    await click(button('Store PIN'));
    const field: HTMLInputElement = dialog().querySelector<HTMLInputElement>(
      '#connection-settings-pin',
    ) as HTMLInputElement;
    field.value = 'secret';
    field.dispatchEvent(new Event('input'));
    await settle();
    await click(button('Save PIN'));

    const save: TestRequest = httpMock.expectOne('/api/bank-connections/2/pin');
    expect(save.request.body).toEqual({ pin: 'secret' });
    save.flush(null, { status: 204, statusText: 'No Content' });
    httpMock.expectOne('/api/bank-connections').flush([bankConnection({ id: 2 })]);
    await settle();
    expect(dialog().textContent).toContain('The PIN is stored encrypted.');
    expect(intervals().every((radio) => !radio.disabled)).toBe(true);
  });

  it('forgets the PIN and turns automatic sync off', async () => {
    await open(bankConnection({ id: 2, sync_interval: 'daily' }));

    await click(button('Forget PIN'));
    httpMock
      .expectOne((r) => r.method === 'DELETE' && r.url === '/api/bank-connections/2/pin')
      .flush(null, { status: 204, statusText: 'No Content' });
    httpMock
      .expectOne('/api/bank-connections')
      .flush([bankConnection({ id: 2, has_pin: false, sync_interval: 'off' })]);
    await settle();

    expect(intervals()[0].checked).toBe(true);
    expect(dialog().textContent).toContain('Automatic sync is off');
  });

  it('changes the linked accounts with the account list', async () => {
    await open(bankConnection({ id: 2 }));

    await click(button('Change accounts'));
    httpMock
      .expectOne('/api/bank-connections/2/accounts')
      .flush([bankAccountProposal({ key: '100/', account_id: 4 })]);
    await settle();
    const select: HTMLSelectElement = dialog().querySelector<HTMLSelectElement>(
      'app-account-links select',
    ) as HTMLSelectElement;
    select.value = 'skip';
    select.dispatchEvent(new Event('change'));
    await settle();
    await click(button('Save accounts'));

    const save: TestRequest = httpMock.expectOne(
      (r) => r.method === 'PUT' && r.url === '/api/bank-connections/2/accounts',
    );
    expect(save.request.body).toEqual({ links: [{ key: '100/', target: { kind: 'skip' } }] });
    save.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    answerAccounts();
  });

  it('removes the connection after confirmation', async () => {
    await open(bankConnection({ id: 2 }));
    await click(button('Remove…'));
    expect(document.activeElement?.textContent?.trim()).toBe('Remove connection');
    await click(button('Remove connection'));
    httpMock
      .expectOne((r) => r.method === 'DELETE' && r.url === '/api/bank-connections/2')
      .flush(null, { status: 204, statusText: 'No Content' });
    httpMock.expectOne('/api/bank-connections').flush([]);
    answerAccounts(null);
    await settle();

    expect(selection.connectionId()).toBeNull();
    expect(dialog().textContent).toContain('Click an account');
  });

  it('says when the chosen account has no connection', async () => {
    await open(bankConnection({ id: 2 }));
    await editor.select(null);
    await settle();
    expect(dialog().textContent).toContain('Click an account');
    selection.accountId.set(5);
    await settle();
    expect(dialog().textContent).toContain('not linked to a bank connection');
  });

  it('asks before unsaved settings are left, and saves them on demand', async () => {
    await open(bankConnection({ id: 2 }), bankConnection({ id: 3, bank_name: 'Other Bank' }));
    await click(intervals()[3]);

    const left: Promise<boolean> = editor.select(3);
    await settle();
    const question: HTMLElement | null = document.querySelector('app-unsaved-dialog');
    expect(question?.textContent).toContain('Testbank');
    Array.from(question?.querySelectorAll('button') ?? [])
      .find((el) => el.textContent?.trim() === 'Save')
      ?.click();
    await settle();
    httpMock
      .expectOne('/api/bank-connections/2/settings')
      .flush(bankConnection({ id: 2, sync_interval: 'weekly' }));
    await expect(left).resolves.toBe(true);
    await settle();
    answerForm(3);
    expect(dialog().querySelector('h2')?.textContent).toBe('Other Bank');
  });

  it('keeps unsaved settings when the panel is closed, but never a typed PIN', async () => {
    await open(bankConnection({ id: 2 }));
    await click(intervals()[3]);
    await click(button('Change PIN'));
    const field = dialog().querySelector<HTMLInputElement>('input[type=password]');
    if (!field) throw new Error('no PIN field');
    field.value = 'secret';
    field.dispatchEvent(new Event('input'));

    fixture.destroy();
    fixture = TestBed.createComponent(ConnectionPanelComponent);
    document.body.append(fixture.nativeElement as HTMLElement);
    await settle();
    answerForm(2);
    await settle();
    expect(intervals()[3].checked).toBe(true);
    expect(dialog().querySelector('input[type=password]')).toBeNull();
  });

  it('forgets a typed PIN when another connection is chosen', async () => {
    await open(bankConnection({ id: 2 }), bankConnection({ id: 3 }));
    await click(button('Change PIN'));
    await editor.select(3);
    await settle();
    answerForm(3);
    await settle();
    expect(dialog().querySelector('input[type=password]')).toBeNull();
  });

  it('opens ready for a new PIN and drops an account of another bank', async () => {
    await open(bankConnection({ id: 2 }), bankConnection({ id: 3 }));
    selection.accountId.set(4);
    await editor.open(3, 'pin');
    await settle();
    answerForm(3);
    await settle();
    expect(document.activeElement).toBe(dialog().querySelector('input[type=password]'));
    expect(selection.accountId()).toBeNull();
    expect(TestBed.inject(DockingController).narrowPanel()?.id).toBe('connection');
  });

  it('shows the new run once a sync has ended', async () => {
    await open(bankConnection({ id: 2 }));
    TestBed.inject(BankConnectionsService).watch(2);
    await settle();
    httpMock.expectOne('/api/bank-connections/2/sync').flush(syncState({ running: false }));
    httpMock.expectOne('/api/bank-connections').flush([bankConnection({ id: 2 })]);
    answerAccounts();
    httpMock
      .expectOne('/api/bank-connections/2/runs')
      .flush([{ ...RUN, id: 2, status: 'ok', new_count: 3, error_code: null }]);
    await settle();
    expect(dialog().textContent).toContain('3 new transactions');
  });

  describe('roles', () => {
    async function openAs(role: 'viewer' | 'editor'): Promise<void> {
      meStub().role.set(role);
      TestBed.inject(FinanceStore).refresh();
      answerAccounts();
      TestBed.inject(BankConnectionsService).reload();
      httpMock.expectOne('/api/bank-connections').flush([bankConnection({ id: 2 })]);
      await editor.select(2);
      await settle();
      httpMock.expectOne('/api/bank-connections/2/runs').flush([RUN]);
      await settle();
    }

    it.each(['viewer', 'editor'] as const)('shows a %s the values only', async (role) => {
      await openAs(role);

      expect(dialog().textContent).toContain('jane');
      expect(dialog().textContent).toContain('Giro');
      expect(dialog().querySelectorAll('button, input, select')).toHaveLength(0);
      httpMock.expectNone('/api/bank-connections/2/tan-methods');
    });

    it('drops unsaved settings and a typed PIN when the role is taken away', async () => {
      await open(bankConnection({ id: 2 }));
      editor.editSettings({ sync_interval: 'off' });
      await settle();
      expect(editor.settingsDirty()).toBe(true);

      meStub().role.set('editor');
      await settle();

      expect(editor.settingsDirty()).toBe(false);
      expect(dialog().querySelectorAll('button, input, select')).toHaveLength(0);
    });
  });
});
