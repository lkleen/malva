import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { TestRequest } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { BankConnectionDialogs } from '../bank-connection-dialogs';
import { bankConnection, syncState } from '../bank-connections.fixture';
import { BankConnectionsService, SYNC_POLL_MS } from '../bank-connections.service';

describe('TanDialogComponent', () => {
  let httpMock: HttpTestingController;
  let appRef: ApplicationRef;
  let closed: boolean;

  beforeEach(() => {
    vi.useFakeTimers();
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
    vi.useRealTimers();
  });

  async function settle(ms = 0): Promise<void> {
    appRef.tick();
    await vi.advanceTimersByTimeAsync(ms);
    appRef.tick();
  }

  async function open(connection: BankConnection, start: boolean): Promise<void> {
    TestBed.inject(BankConnectionDialogs)
      .openTan(connection, start)
      .subscribe(() => (closed = true));
    await settle();
  }

  function dialog(): HTMLElement {
    const el: HTMLElement | null = document.querySelector('app-tan-dialog');
    if (!el) throw new Error('TAN dialog not rendered');
    return el;
  }

  function button(label: string): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(
      dialog().querySelectorAll<HTMLButtonElement>('button'),
    ).find((el: HTMLButtonElement) => el.textContent?.trim() === label);
    if (!found) throw new Error(`button "${label}" not rendered`);
    return found;
  }

  async function type(selector: string, value: string): Promise<void> {
    const el: HTMLInputElement = dialog().querySelector<HTMLInputElement>(
      selector,
    ) as HTMLInputElement;
    el.value = value;
    el.dispatchEvent(new Event('input'));
    await settle();
  }

  it('asks for the PIN without a stored one, sends it once and clears it', async () => {
    await open(bankConnection({ id: 3, has_pin: false }), true);
    httpMock.expectNone('/api/bank-connections/3/sync');

    await type('#tan-dialog-pin', 'secret');
    button('Start sync').click();
    await settle();

    const start: TestRequest = httpMock.expectOne('/api/bank-connections/3/sync');
    expect(start.request.body).toEqual({ pin: 'secret' });
    start.flush({ run_id: 7 }, { status: 202, statusText: 'Accepted' });
    await settle();
    expect(dialog().querySelector('#tan-dialog-pin')).toBeNull();
    expect(dialog().textContent).toContain('The sync is running');

    httpMock
      .expectOne('/api/bank-connections/3/sync')
      .flush(syncState({ challenge: { kind: 'tan', message: 'Enter the SMS TAN', image: null } }));
    await settle();
    expect(dialog().textContent).toContain('Enter the SMS TAN');

    await type('app-tan-challenge input', '424242');
    button('Confirm').click();
    await settle();
    const answer: TestRequest = httpMock.expectOne('/api/bank-connections/3/sync/tan');
    expect(answer.request.body).toEqual({ tan: '424242' });
    answer.flush(syncState({ running: false }));
    await settle();
    httpMock.expectOne('/api/bank-connections').flush([]);
    await settle();

    expect(closed).toBe(true);
  });

  it('starts right away with a stored PIN and confirms a decoupled approval', async () => {
    await open(bankConnection({ id: 3 }), true);
    httpMock
      .expectOne('/api/bank-connections/3/sync')
      .flush({ run_id: 7 }, { status: 202, statusText: 'Accepted' });
    await settle();
    httpMock
      .expectOne('/api/bank-connections/3/sync')
      .flush(syncState({ challenge: { kind: 'decoupled', message: null, image: null } }));
    await settle();

    button('I approved it').click();
    await settle();
    const answer: TestRequest = httpMock.expectOne('/api/bank-connections/3/sync/tan');
    expect(answer.request.body).toEqual({});
    answer.flush(syncState());
    await settle(SYNC_POLL_MS);
    httpMock.expectOne('/api/bank-connections/3/sync').flush(syncState({ running: false }));
    httpMock.expectOne('/api/bank-connections').flush([]);
    await settle();

    expect(closed).toBe(true);
  });

  it('shows that a sync is busy and follows it', async () => {
    await open(bankConnection({ id: 3 }), true);
    httpMock
      .expectOne('/api/bank-connections/3/sync')
      .flush({ error: 'busy' }, { status: 409, statusText: 'Conflict' });
    await settle();

    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('already running');
    expect(TestBed.inject(BankConnectionsService).syncStates().has(3)).toBe(true);
    httpMock.expectOne('/api/bank-connections/3/sync').flush(syncState({ running: false }));
    httpMock.expectOne('/api/bank-connections').flush([]);
    await settle();
    // The problem stays on screen until the user closes it.
    expect(closed).toBe(false);
  });

  it('asks for the PIN again when the bank rejects it', async () => {
    await open(bankConnection({ id: 3, has_pin: false }), true);
    await type('#tan-dialog-pin', 'wrong');
    button('Start sync').click();
    await settle();
    httpMock
      .expectOne('/api/bank-connections/3/sync')
      .flush({ error: 'pin-rejected' }, { status: 400, statusText: 'Bad Request' });
    await settle();

    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(
      'The bank rejected the PIN',
    );
    expect(dialog().querySelector<HTMLInputElement>('#tan-dialog-pin')?.value).toBe('');
  });

  it('shows an expired TAN', async () => {
    const service: BankConnectionsService = TestBed.inject(BankConnectionsService);
    service.watch(3);
    await settle();
    httpMock
      .expectOne('/api/bank-connections/3/sync')
      .flush(syncState({ challenge: { kind: 'tan', message: null, image: null } }));
    await open(bankConnection({ id: 3 }), false);

    await type('app-tan-challenge input', '111111');
    button('Confirm').click();
    await settle();
    httpMock
      .expectOne('/api/bank-connections/3/sync/tan')
      .flush({ error: 'tan-expired' }, { status: 400, statusText: 'Bad Request' });
    await settle();

    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('not entered in time');
  });
});
