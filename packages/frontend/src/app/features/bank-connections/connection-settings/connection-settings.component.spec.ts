import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { TestRequest } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { BankConnection, TanMethodOption } from '@malva/shared/contracts/bank-connections';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { account } from '../../transactions/testing/transaction-fixture';
import { BankConnectionDialogs } from '../bank-connection-dialogs';
import { bankAccountProposal, bankConnection } from '../bank-connections.fixture';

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

describe('ConnectionSettingsComponent', () => {
  let httpMock: HttpTestingController;
  let appRef: ApplicationRef;
  let closed: boolean;

  beforeEach(() => {
    installMutationObserverMock();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), BankConnectionDialogs],
    });
    httpMock = TestBed.inject(HttpTestingController);
    appRef = TestBed.inject(ApplicationRef);
    closed = false;
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    vi.unstubAllGlobals();
  });

  async function settle(): Promise<void> {
    appRef.tick();
    await new Promise((resolve) => setTimeout(resolve, 20));
    appRef.tick();
  }

  async function open(connection: BankConnection, confirmRemove = false): Promise<void> {
    TestBed.inject(BankConnectionDialogs)
      .openSettings(connection, confirmRemove)
      .subscribe(() => (closed = true));
    await settle();
    httpMock.expectOne(`/api/bank-connections/${connection.id}/tan-methods`).flush(METHODS);
    httpMock
      .expectOne('/api/accounts')
      .flush([
        account({ id: 4, label: 'Giro', bank_connection_id: connection.id }),
        account({ id: 5, label: 'Old', bank_connection_id: null }),
      ]);
    httpMock.expectOne(`/api/bank-connections/${connection.id}/runs`).flush([
      {
        id: 1,
        bank_connection_id: connection.id,
        trigger: 'manual',
        started_at: '2026-12-19T06:02:00Z',
        ended_at: '2026-12-19T06:03:00Z',
        status: 'failed',
        new_count: 0,
        error_code: 'bank-unreachable',
      },
    ]);
    await settle();
  }

  function dialog(): HTMLElement {
    const el: HTMLElement | null = document.querySelector('app-connection-settings');
    if (!el) throw new Error('settings not rendered');
    return el;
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
    httpMock.expectOne('/api/accounts').flush([]);
  });

  it('removes the connection after confirmation', async () => {
    await open(bankConnection({ id: 2 }), true);

    expect(document.activeElement?.textContent?.trim()).toBe('Remove connection');
    await click(button('Remove connection'));
    httpMock
      .expectOne((r) => r.method === 'DELETE' && r.url === '/api/bank-connections/2')
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle();

    expect(closed).toBe(true);
  });
});
