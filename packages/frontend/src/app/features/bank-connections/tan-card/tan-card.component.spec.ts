import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import { bankConnection, syncState } from '../bank-connections.fixture';
import { BankConnectionsService, SYNC_POLL_MS } from '../bank-connections.service';
import { BankSyncs } from '../bank-syncs.service';
import { TanCardComponent } from './tan-card.component';
import { meStub, provideMe } from '../../panels/testing/me-stub';

describe('TanCardComponent', () => {
  let httpMock: HttpTestingController;
  let fixture: ComponentFixture<TanCardComponent>;
  let root: HTMLElement;
  let syncs: BankSyncs;

  const CHALLENGE = { kind: 'decoupled', message: null, image: null } as const;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      imports: [TanCardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideMe()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    syncs = TestBed.inject(BankSyncs);
    fixture = TestBed.createComponent(TanCardComponent);
    root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
  });

  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
  });

  async function settle(ms = 0): Promise<void> {
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(ms);
    TestBed.tick();
  }

  /** The list the connections come from; every reload answers it again. */
  async function load(...connections: BankConnection[]): Promise<void> {
    TestBed.inject(BankConnectionsService).reload();
    httpMock.expectOne('/api/bank-connections').flush(connections);
    await settle();
  }

  async function open(connection: BankConnection): Promise<void> {
    if (connection.has_pin) syncs.enterTan(connection);
    else syncs.syncNow(connection);
    await settle();
  }

  /** The run of a connection asks for a TAN. */
  async function ask(id: number, runId = 7): Promise<void> {
    TestBed.inject(BankConnectionsService).watch(id);
    await settle();
    httpMock
      .expectOne(`/api/bank-connections/${id}/sync`)
      .flush(syncState({ run_id: runId, challenge: CHALLENGE }));
    await settle();
  }

  function isOpen(): boolean {
    return root.querySelector('.tan-card:not([hidden])') !== null;
  }

  function dialog(): HTMLElement {
    const el: HTMLElement | null = root.querySelector('.tan-card:not([hidden])');
    if (!el) throw new Error('no TAN card shown');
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
    await open(bankConnection({ id: 3, has_pin: false }));
    httpMock.expectNone('/api/bank-connections/3/sync');

    await type('input[type=password]', 'secret');
    button('Start sync').click();
    await settle();

    const start: TestRequest = httpMock.expectOne('/api/bank-connections/3/sync');
    expect(start.request.body).toEqual({ pin: 'secret' });
    start.flush({ run_id: 7 }, { status: 202, statusText: 'Accepted' });
    await settle();
    expect(dialog().querySelector('input[type=password]')).toBeNull();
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

    expect(isOpen()).toBe(false);
  });

  it('starts right away with a stored PIN and confirms a decoupled approval', async () => {
    await open(bankConnection({ id: 3 }));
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

    expect(isOpen()).toBe(false);
  });

  it('shows that a sync is busy and follows it', async () => {
    await open(bankConnection({ id: 3 }));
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
    expect(isOpen()).toBe(true);
  });

  it('asks for the PIN again when the bank rejects it', async () => {
    await open(bankConnection({ id: 3, has_pin: false }));
    await type('input[type=password]', 'wrong');
    button('Start sync').click();
    await settle();
    httpMock
      .expectOne('/api/bank-connections/3/sync')
      .flush({ error: 'pin-rejected' }, { status: 400, statusText: 'Bad Request' });
    await settle();

    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(
      'The bank rejected the PIN',
    );
    expect(dialog().querySelector<HTMLInputElement>('input[type=password]')?.value).toBe('');
  });

  it('shows an expired TAN', async () => {
    await load(bankConnection({ id: 3 }));
    TestBed.inject(BankConnectionsService).watch(3);
    await settle();
    httpMock
      .expectOne('/api/bank-connections/3/sync')
      .flush(syncState({ challenge: { kind: 'tan', message: null, image: null } }));
    await settle();

    await type('app-tan-challenge input', '111111');
    button('Confirm').click();
    await settle();
    httpMock
      .expectOne('/api/bank-connections/3/sync/tan')
      .flush({ error: 'tan-expired' }, { status: 400, statusText: 'Bad Request' });
    await settle();

    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('not entered in time');
  });

  it('opens by itself once per run, without taking the focus', async () => {
    const field: HTMLInputElement = document.createElement('input');
    document.body.append(field);
    field.focus();
    await load(bankConnection({ id: 3 }));
    await ask(3);
    expect(dialog().textContent).toContain('Testbank');
    expect(document.activeElement).toBe(field);

    button('Close').click();
    await settle(SYNC_POLL_MS);
    httpMock
      .expectOne('/api/bank-connections/3/sync')
      .flush(syncState({ run_id: 7, challenge: CHALLENGE }));
    await settle();
    expect(isOpen()).toBe(false);

    // The same run again, on demand: no second sync is started.
    syncs.enterTan(bankConnection({ id: 3 }));
    await settle();
    httpMock.expectNone('/api/bank-connections/3/sync');
    expect(dialog().textContent).toContain('I approved it');
    field.remove();
  });

  it('gives the focus back to the button it was opened with', async () => {
    const opener: HTMLButtonElement = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    await open(bankConnection({ id: 3, has_pin: false }));
    expect(document.activeElement).toBe(dialog().querySelector('input'));

    dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('handles several connections one after the other and keeps what was typed', async () => {
    const other: BankConnection = bankConnection({ id: 4, bank_name: 'Other Bank' });
    await load(bankConnection({ id: 3, has_pin: false }), other);
    await open(bankConnection({ id: 3, has_pin: false }));
    await type('input[type=password]', 'secret');
    await ask(4);

    expect(dialog().textContent).toContain('Testbank');
    expect(dialog().textContent).toContain('Also waiting');
    button('Other Bank').click();
    await settle();
    expect(dialog().textContent).toContain('I approved it');

    button('Close').click();
    await settle();
    expect(dialog().querySelector<HTMLInputElement>('input[type=password]')?.value).toBe('secret');
    expect(dialog().textContent).not.toContain('Also waiting');
  });

  it('closes when the connection is removed', async () => {
    await open(bankConnection({ id: 3, has_pin: false }));
    syncs.forget(3);
    await settle();
    expect(isOpen()).toBe(false);
  });

  it('closes the prompts when the role is taken away', async () => {
    await open(bankConnection({ id: 3, has_pin: false }));
    expect(isOpen()).toBe(true);

    meStub().role.set('viewer');
    await settle();

    expect(isOpen()).toBe(false);
  });
});
