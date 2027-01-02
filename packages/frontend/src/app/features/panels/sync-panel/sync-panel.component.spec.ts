import { LiveAnnouncer } from '@angular/cdk/a11y';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { BankConnection, TanChallenge } from '@malva/shared/contracts/bank-connections';
import type { MockInstance } from 'vitest';
import { TRACE_ID_A, serverError } from '../../../core/utils/testing/traced-response';
import { DockingController, provideDocking } from '../../../shared/docking/docking.controller';
import { bankConnection, syncState } from '../../bank-connections/bank-connections.fixture';
import { BANK_CONNECTIONS_LAYOUT } from '../../bank-connections/bank-connections.layout';
import {
  BankConnectionsService,
  SYNC_POLL_MS,
} from '../../bank-connections/bank-connections.service';
import { BankConnectionsView } from '../../bank-connections/bank-connections.view';
import { BankSyncs } from '../../bank-connections/bank-syncs.service';
import { ConnectionEditor } from '../connection-panel/connection-editor';
import { meStub, provideMe } from '../testing/me-stub';
import { SyncPanelComponent } from './sync-panel.component';

const AT = '2027-01-01T20:00:00Z';
const DECOUPLED: TanChallenge = { kind: 'decoupled', message: null, image: null };
const TAN: TanChallenge = { kind: 'tan', message: 'Enter the SMS TAN', image: null };

describe('SyncPanelComponent', () => {
  let httpMock: HttpTestingController;
  let fixture: ComponentFixture<SyncPanelComponent>;
  let root: HTMLElement;
  let view: BankConnectionsView;
  let announce: MockInstance<LiveAnnouncer['announce']>;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      imports: [SyncPanelComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideDocking(BANK_CONNECTIONS_LAYOUT),
        ConnectionEditor,
        BankConnectionsView,
        provideMe(),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce').mockResolvedValue();
    TestBed.inject(DockingController).narrow.set(true);
    view = TestBed.inject(BankConnectionsView);
    fixture = TestBed.createComponent(SyncPanelComponent);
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

  async function load(...connections: BankConnection[]): Promise<void> {
    TestBed.inject(BankConnectionsService).reload();
    httpMock.expectOne('/api/bank-connections').flush(connections);
    await settle();
  }

  /** Chooses a connection; what the server knows of its last sync is nothing unless given. */
  async function choose(connection: BankConnection, last = syncState({ running: false })) {
    void view.choose(connection);
    await settle();
    sync(connection.id).flush(last);
    await settle();
  }

  function sync(id: number): TestRequest {
    return httpMock.expectOne(
      (r) => r.method === 'GET' && r.url === `/api/bank-connections/${id}/sync`,
    );
  }

  function started(id: number): TestRequest {
    return httpMock.expectOne(
      (r) => r.method === 'POST' && r.url === `/api/bank-connections/${id}/sync`,
    );
  }

  async function press(connection: BankConnection): Promise<void> {
    void view.sync(connection);
    await settle();
    await settle(); // The focus moves after the panel has come to the front.
    await settle();
  }

  function text(): string {
    return (root.textContent ?? '').replace(/\s+/g, ' ');
  }

  function alert(): string {
    return root.querySelector('[role="alert"]')?.textContent ?? '';
  }

  function button(label: string): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(
      root.querySelectorAll<HTMLButtonElement>('button'),
    ).find((el: HTMLButtonElement) => el.textContent?.trim() === label);
    if (!found) throw new Error(`button "${label}" not rendered`);
    return found;
  }

  function pinField(): HTMLInputElement | null {
    return root.querySelector<HTMLInputElement>('input[type=password]');
  }

  async function type(selector: string, value: string): Promise<void> {
    const el: HTMLInputElement | null = root.querySelector<HTMLInputElement>(selector);
    if (!el) throw new Error(`${selector} not rendered`);
    el.value = value;
    el.dispatchEvent(new Event('input'));
    await settle();
  }

  it('asks for the PIN without a stored one, sends it once and clears it', async () => {
    const connection: BankConnection = bankConnection({ id: 3, has_pin: false });
    await load(connection);
    await choose(connection);
    await press(connection);
    httpMock.expectNone('/api/bank-connections/3/sync');
    expect(document.activeElement).toBe(pinField());
    expect(text()).toContain('PIN needed');
    expect(TestBed.inject(BankSyncs).needsUser()).toBe(true);

    await type('input[type=password]', 'secret');
    button('Start sync').click();
    await settle();
    const start: TestRequest = started(3);
    expect(start.request.body).toEqual({ pin: 'secret' });
    expect(pinField()).toBeNull();
    expect(text()).toContain('Starting the sync');
    start.flush({ run_id: 7 }, { status: 202, statusText: 'Accepted' });
    await settle();

    sync(3).flush(
      syncState({ challenge: TAN, messages: [{ seq: 1, at: AT, kind: 'tan-requested' }] }),
    );
    await settle();
    expect(text()).toContain('Enter the SMS TAN');
    await type('app-tan-challenge input', '424242');
    button('Confirm').click();
    await settle();
    const answer: TestRequest = httpMock.expectOne('/api/bank-connections/3/sync/tan');
    expect(answer.request.body).toEqual({ tan: '424242' });
    answer.flush(
      syncState({ running: false, messages: [{ seq: 1, at: AT, kind: 'done', new_count: 12 }] }),
    );
    await settle();
    expect(text()).toContain('Sync finished, 12 new transactions');
  });

  it('starts right away with a stored PIN and confirms a decoupled approval', async () => {
    const connection: BankConnection = bankConnection({ id: 3 });
    await load(connection);
    await choose(connection);
    await press(connection);
    started(3).flush({ run_id: 7 });
    await settle();
    sync(3).flush(
      syncState({ challenge: DECOUPLED, messages: [{ seq: 1, at: AT, kind: 'tan-requested' }] }),
    );
    await settle();

    button('I approved it').click();
    await settle();
    const answer: TestRequest = httpMock.expectOne('/api/bank-connections/3/sync/tan');
    expect(answer.request.body).toEqual({});
    expect(button('I approved it').disabled).toBe(true);
    answer.flush(syncState());
    await settle();
    expect(root.querySelector('app-tan-challenge')).toBeNull();
  });

  it('shows the photoTAN image', async () => {
    const connection: BankConnection = bankConnection({ id: 3 });
    await load(connection);
    await choose(
      connection,
      syncState({
        challenge: { kind: 'phototan', message: null, image: 'data:image/png;base64,AAAA' },
        messages: [{ seq: 1, at: AT, kind: 'tan-requested' }],
      }),
    );
    expect(root.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
  });

  it('shows the steps with the texts of the bank as plain text, also after the end', async () => {
    const connection: BankConnection = bankConnection({ id: 3 });
    await load(connection);
    await choose(
      connection,
      syncState({
        running: false,
        messages: [
          { seq: 1, at: AT, kind: 'connecting' },
          { seq: 2, at: AT, kind: 'bank', code: 10, text: '<b>Nachricht</b> entgegengenommen' },
          { seq: 3, at: AT, kind: 'fetching', account: 'Giro' },
          {
            seq: 4,
            at: AT,
            kind: 'fetched',
            account: 'Giro',
            count: 12,
            from: '2026-12-08',
            overlap_days: 10,
          },
          { seq: 5, at: AT, kind: 'done', new_count: 0 },
        ],
      }),
    );

    expect(root.querySelectorAll('[role="log"] li')).toHaveLength(3);
    expect(text()).toContain('Connected to Testbank');
    expect(text()).toContain('0010 <b>Nachricht</b> entgegengenommen');
    expect(text()).toContain('Giro: 12 entries fetched, from Dec 8, 2026 on');
    expect(text()).toContain('fetches the 10 days before');
    expect(text()).toContain('no new transactions');
  });

  it('does not speak of days fetched again when a sync fetched all the bank has', async () => {
    const connection: BankConnection = bankConnection({ id: 3 });
    await load(connection);
    await choose(
      connection,
      syncState({
        running: false,
        messages: [
          {
            seq: 1,
            at: AT,
            kind: 'fetched',
            account: 'Giro',
            count: 1,
            from: null,
            overlap_days: 0,
          },
        ],
      }),
    );

    expect(text()).toContain('Giro: 1 entry fetched, all the bank still has');
    expect(text()).not.toContain('days before');
  });

  it('says why the last sync failed and syncs again', async () => {
    const connection: BankConnection = bankConnection({ id: 3, last_sync_status: 'failed' });
    await load(connection);
    await choose(
      connection,
      syncState({
        running: false,
        messages: [{ seq: 1, at: AT, kind: 'failed', error: 'bank-refused', trace_id: TRACE_ID_A }],
      }),
    );
    expect(text()).toContain('The bank refused the sync');
    expect(text()).toContain(TRACE_ID_A);

    button('Sync again').click();
    await settle();
    expect(started(3).request.body).toEqual({});
  });

  it('does not offer to send a stored PIN again that the bank rejected', async () => {
    const connection: BankConnection = bankConnection({ id: 3, paused_reason: 'pin-rejected' });
    const failed = syncState({
      running: false,
      messages: [{ seq: 1, at: AT, kind: 'failed', error: 'pin-rejected', trace_id: null }],
    });
    await load(connection);
    await choose(connection, failed);
    expect(button('Change PIN')).toBeTruthy();
    expect(() => button('Sync again')).toThrow();

    meStub().role.set('editor');
    await settle();
    expect(() => button('Change PIN')).toThrow();
    expect(() => button('Sync again')).toThrow();
  });

  it('shows that a sync is busy, with the trace id, and follows it', async () => {
    const connection: BankConnection = bankConnection({ id: 3 });
    await load(connection);
    await choose(connection);
    await press(connection);
    started(3).flush({ error: 'busy' }, { ...serverError(TRACE_ID_A), status: 409 });
    await settle();
    expect(alert()).toContain('already running');
    expect(alert()).toContain(TRACE_ID_A);

    sync(3).flush(syncState({ messages: [{ seq: 1, at: AT, kind: 'connecting' }] }));
    await settle();
    expect(alert()).toContain('already running');
    expect(text()).toContain('Connecting to Testbank');

    await settle(SYNC_POLL_MS);
    sync(3).flush(
      syncState({ running: false, messages: [{ seq: 1, at: AT, kind: 'done', new_count: 1 }] }),
    );
    httpMock.expectOne('/api/bank-connections').flush([connection]);
    await settle();
    expect(alert()).toBe('');
    expect(text()).toContain('1 new transaction');
  });

  it('asks for the PIN again when the bank rejects it', async () => {
    const connection: BankConnection = bankConnection({ id: 3, has_pin: false });
    await load(connection);
    await choose(connection);
    await press(connection);
    await type('input[type=password]', 'wrong');
    button('Start sync').click();
    await settle();
    started(3).flush({ error: 'pin-rejected' }, { status: 400, statusText: 'Bad Request' });
    await settle();

    expect(alert()).toContain('The bank rejected the PIN');
    expect(pinField()?.value).toBe('');
  });

  it('asks for the PIN when it was forgotten meanwhile', async () => {
    const connection: BankConnection = bankConnection({ id: 3 });
    await load(connection);
    await choose(connection);
    await press(connection);
    started(3).flush({ error: 'pin-required' }, { status: 400, statusText: 'Bad Request' });
    httpMock.expectOne('/api/bank-connections').flush([{ ...connection, has_pin: false }]);
    await settle();
    expect(alert()).toContain('No PIN is stored');
    expect(pinField()).not.toBeNull();

    button('Cancel').click();
    await settle();
    expect(pinField()).toBeNull();
    expect(TestBed.inject(BankSyncs).needsUser()).toBe(false);
  });

  it('shows an expired TAN', async () => {
    const connection: BankConnection = bankConnection({ id: 3 });
    await load(connection);
    await choose(
      connection,
      syncState({ challenge: TAN, messages: [{ seq: 1, at: AT, kind: 'tan-requested' }] }),
    );
    await type('app-tan-challenge input', '111111');
    button('Confirm').click();
    await settle();
    httpMock
      .expectOne('/api/bank-connections/3/sync/tan')
      .flush({ error: 'tan-expired' }, { status: 400, statusText: 'Bad Request' });
    await settle();
    expect(alert()).toContain('not entered in time');
  });

  it('announces a TAN request once per run, without the focus or another choice', async () => {
    const field: HTMLInputElement = document.createElement('input');
    document.body.append(field);
    const shown: BankConnection = bankConnection({ id: 3 });
    await load(shown, bankConnection({ id: 4, bank_name: 'Other Bank' }));
    await choose(shown);
    field.focus();

    TestBed.inject(BankConnectionsService).watch(4);
    await settle();
    for (let poll = 0; poll < 2; poll++) {
      sync(4).flush(syncState({ challenge: DECOUPLED }));
      await settle(SYNC_POLL_MS);
    }

    expect(announce).toHaveBeenCalledExactlyOnceWith('Other Bank needs a TAN');
    expect(document.activeElement).toBe(field);
    expect(root.querySelector('h2')?.textContent).toBe('Testbank');
    expect(root.querySelector('app-tan-challenge')).toBeNull();
    field.remove();
  });

  it('never carries a typed PIN or TAN over to another connection', async () => {
    const first: BankConnection = bankConnection({ id: 3, has_pin: false });
    const second: BankConnection = bankConnection({ id: 4, has_pin: false });
    await load(first, second);
    await choose(first);
    await press(first);
    await type('input[type=password]', 'secret');

    await choose(second);
    await press(second);
    expect(pinField()?.value).toBe('');

    await choose(first);
    expect(pinField()?.value).toBe('');
  });

  it('follows two connections at once and shows each its own sync', async () => {
    const first: BankConnection = bankConnection({ id: 3 });
    const second: BankConnection = bankConnection({ id: 4, bank_name: 'Other Bank' });
    await load(first, second);
    await choose(first, syncState({ messages: [{ seq: 1, at: AT, kind: 'connecting' }] }));
    await choose(
      second,
      syncState({
        run_id: 8,
        challenge: TAN,
        messages: [{ seq: 1, at: AT, kind: 'tan-requested' }],
      }),
    );
    expect(text()).toContain('Enter the SMS TAN');

    void view.choose(first);
    await settle();
    expect(text()).toContain('Connecting to Testbank');
    expect(root.querySelector('app-tan-challenge')).toBeNull();
  });

  it('says when the progress could not be loaded, and loads it again', async () => {
    const connection: BankConnection = bankConnection({ id: 3 });
    await load(connection);
    void view.choose(connection);
    await settle();
    sync(3).flush('boom', serverError(TRACE_ID_A));
    await settle();
    expect(alert()).toContain(TRACE_ID_A);

    button('Load again').click();
    sync(3).flush(syncState({ running: false }));
    await settle();
    expect(alert()).toBe('');
    expect(text()).toContain('No messages');
  });

  it('shows nothing any more when the connection is removed', async () => {
    const connection: BankConnection = bankConnection({ id: 3, has_pin: false });
    await load(connection);
    await choose(connection);
    await press(connection);
    TestBed.inject(BankSyncs).forget(3);
    await load();
    expect(text()).toContain('Choose a connection');
  });

  it('shows a viewer no messages and asks for none', async () => {
    meStub().role.set('viewer');
    const connection: BankConnection = bankConnection({ id: 3 });
    await load(connection);
    void view.choose(connection);
    await settle();
    httpMock.expectNone('/api/bank-connections/3/sync');
    expect(text()).toContain('Only owners and editors');
  });

  it('stops asking for the PIN when the role is taken away', async () => {
    const connection: BankConnection = bankConnection({ id: 3, has_pin: false });
    await load(connection);
    await choose(connection);
    await press(connection);
    expect(pinField()).not.toBeNull();

    meStub().role.set('viewer');
    await settle();
    expect(pinField()).toBeNull();
    meStub().role.set('owner');
    await settle();
    expect(pinField()).toBeNull();
  });
});
