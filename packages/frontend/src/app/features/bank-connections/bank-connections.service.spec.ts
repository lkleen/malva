import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { SyncMessage } from '@malva/shared/contracts/bank-connections';
import { FinanceStore } from '../../core/finance/finance.store';
import { TRACE_ID_A, serverError } from '../../core/utils/testing/traced-response';
import { BankConnectionsService, SYNC_POLL_MS } from './bank-connections.service';
import { bankConnection, syncState } from './bank-connections.fixture';
import { meStub, provideMe } from '../panels/testing/me-stub';

describe('BankConnectionsService', () => {
  let service: BankConnectionsService;
  let httpMock: HttpTestingController;
  let ended: number[];

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideMe()],
    });
    service = TestBed.inject(BankConnectionsService);
    httpMock = TestBed.inject(HttpTestingController);
    ended = [];
    service.runEnded.subscribe((id: number) => ended.push(id));
  });

  afterEach(() => {
    httpMock.verify();
    vi.useRealTimers();
  });

  async function tick(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
  }

  function expectPoll(id: number): TestRequest {
    const request: TestRequest = httpMock.expectOne(`/api/bank-connections/${id}/sync`);
    expect(request.request.method).toBe('GET');
    return request;
  }

  it('loads the list', () => {
    service.refresh().subscribe();
    httpMock.expectOne('/api/bank-connections').flush([bankConnection({ id: 3 })]);

    expect(service.connections()?.map((c) => c.id)).toEqual([3]);
    expect(service.connection(3).bank_name).toBe('Testbank');
    expect(() => service.connection(4)).toThrow();
  });

  it('reloads the shared data when a sync ends, once a page has used it', async () => {
    TestBed.inject(FinanceStore).refresh();
    httpMock.expectOne('/api/accounts').flush([]);
    httpMock.expectOne('/api/transactions').flush({ columns: [], rows: [] });
    httpMock.expectOne('/api/categories').flush([]);

    service.watch(1);
    await tick(0);
    expectPoll(1).flush(syncState({ running: false }));

    httpMock.expectOne('/api/bank-connections').flush([bankConnection()]);
    httpMock.expectOne('/api/accounts').flush([]);
    httpMock.expectOne('/api/transactions').flush({ columns: [], rows: [] });
    httpMock.expectOne('/api/categories').flush([]);
    expect(ended).toEqual([1]);
  });

  it('starts a sync, polls it while it runs and reloads the list when it ends', async () => {
    service.startSync(1, {}).subscribe();
    const start: TestRequest = httpMock.expectOne('/api/bank-connections/1/sync');
    expect(start.request.method).toBe('POST');
    start.flush({ run_id: 7 }, { status: 202, statusText: 'Accepted' });
    expect(service.syncStates().get(1)?.running).toBe(true);

    await tick(0);
    expectPoll(1).flush(syncState());
    await tick(SYNC_POLL_MS - 1);
    httpMock.expectNone('/api/bank-connections/1/sync');
    await tick(1);
    expectPoll(1).flush(
      syncState({ challenge: { kind: 'decoupled', message: null, image: null } }),
    );
    expect(service.syncStates().get(1)?.challenge?.kind).toBe('decoupled');

    await tick(SYNC_POLL_MS);
    expectPoll(1).flush(syncState({ running: false }));
    expect(service.syncStates().has(1)).toBe(false);
    expect(ended).toEqual([]);

    httpMock.expectOne('/api/bank-connections').flush([bankConnection({ last_sync_status: 'ok' })]);
    expect(ended).toEqual([1]);
    await tick(SYNC_POLL_MS * 2);
    httpMock.expectNone('/api/bank-connections/1/sync');
  });

  it('follows the running sync when "Sync now" answers busy', async () => {
    let failed = false;
    service.startSync(1, {}).subscribe({ error: () => (failed = true) });
    httpMock
      .expectOne('/api/bank-connections/1/sync')
      .flush({ error: 'busy' }, { status: 409, statusText: 'Conflict' });

    expect(failed).toBe(true);
    expect(service.syncStates().has(1)).toBe(true);
    await tick(0);
    expectPoll(1).flush(syncState({ running: false }));
    httpMock.expectOne('/api/bank-connections').flush([]);
    expect(ended).toEqual([1]);
  });

  it('follows nothing when the sync could not start', () => {
    service.startSync(1, {}).subscribe({ error: () => undefined });
    httpMock
      .expectOne('/api/bank-connections/1/sync')
      .flush({ error: 'pin-required' }, { status: 400, statusText: 'Bad Request' });

    expect(service.syncStates().has(1)).toBe(false);
  });

  it('drops a poll answer that is older than a TAN answer', async () => {
    service.watch(1);
    await tick(0);
    expectPoll(1).flush(syncState({ challenge: { kind: 'tan', message: null, image: null } }));
    await tick(SYNC_POLL_MS);
    const slowPoll: TestRequest = expectPoll(1);

    service.answerTan(1, { tan: '123456' }).subscribe();
    const answer: TestRequest = httpMock.expectOne('/api/bank-connections/1/sync/tan');
    expect(answer.request.body).toEqual({ tan: '123456' });
    answer.flush(syncState());
    expect(service.syncStates().get(1)?.challenge).toBeNull();

    // The poll was sent before the answer; its challenge is stale.
    slowPoll.flush(syncState({ challenge: { kind: 'tan', message: null, image: null } }));
    expect(service.syncStates().get(1)?.challenge).toBeNull();

    await tick(SYNC_POLL_MS);
    expectPoll(1).flush(syncState({ running: false }));
    httpMock.expectOne('/api/bank-connections').flush([]);
  });

  it('ends the watch when polling fails', async () => {
    service.watch(1);
    await tick(0);
    expectPoll(1).flush({ error: 'not-found' }, { status: 404, statusText: 'Not Found' });

    expect(service.syncStates().has(1)).toBe(false);
    httpMock.expectOne('/api/bank-connections').flush([]);
    expect(ended).toEqual([1]);
  });

  it('does not let an older answer replace a saved connection', () => {
    service.reload();
    httpMock.expectOne('/api/bank-connections').flush([bankConnection({ id: 3 })]);
    service.reload();
    service.store(bankConnection({ id: 3, sync_interval: 'weekly' }));
    httpMock
      .expectOne('/api/bank-connections')
      .flush([bankConnection({ id: 3, sync_interval: 'daily' })]);
    expect(service.connection(3).sync_interval).toBe('weekly');
  });

  it('keeps the list and says why when a reload fails', () => {
    service.reload();
    httpMock.expectOne('/api/bank-connections').flush([bankConnection({ id: 3 })]);
    service.reload();
    httpMock.expectOne('/api/bank-connections').flush('boom', serverError(TRACE_ID_A));
    expect(service.connections()?.length).toBe(1);
    expect(service.refreshError()?.traceId).toBe(TRACE_ID_A);
    service.reload();
    httpMock.expectOne('/api/bank-connections').flush([]);
    expect(service.refreshError()).toBeNull();
  });

  it('follows no sync for a viewer', async () => {
    meStub().role.set('viewer');
    service.watch(1);
    await tick(SYNC_POLL_MS);

    httpMock.expectNone('/api/bank-connections/1/sync');
    expect(service.syncStates().size).toBe(0);
  });

  it('stops following when the role is taken away', async () => {
    service.watch(1);
    await tick(0);
    expectPoll(1).flush(syncState());

    meStub().role.set('viewer');
    TestBed.tick();
    await tick(SYNC_POLL_MS);

    httpMock.expectNone('/api/bank-connections/1/sync');
    expect(service.syncStates().size).toBe(0);
  });

  describe('the state of a run that is not followed', () => {
    const MESSAGES: readonly SyncMessage[] = [
      { seq: 1, at: '2027-01-01T20:00:00Z', kind: 'connecting' },
      { seq: 2, at: '2027-01-01T20:00:01Z', kind: 'done', new_count: 3 },
    ];

    it('keeps the last state once the run has ended, until the next one starts', async () => {
      service.watch(1);
      await tick(0);
      expectPoll(1).flush(syncState({ running: false, messages: MESSAGES }));
      httpMock.expectOne('/api/bank-connections').flush([bankConnection()]);

      expect(service.syncStates().has(1)).toBe(false);
      expect(service.latestStates().get(1)?.messages).toEqual(MESSAGES);

      service.startSync(1, {}).subscribe();
      httpMock.expectOne('/api/bank-connections/1/sync').flush({ run_id: 8 });
      expect(service.latestStates().get(1)?.messages).toEqual([]);
      await tick(0);
      expectPoll(1).flush(syncState({ running: false, run_id: 8 }));
      httpMock.expectOne('/api/bank-connections').flush([bankConnection()]);
    });

    it('loads an ended run without reporting its end', () => {
      service.loadState(1);
      service.loadState(1);
      expectPoll(1).flush(syncState({ running: false, messages: MESSAGES }));

      expect(service.latestStates().get(1)?.messages).toEqual(MESSAGES);
      httpMock.expectNone('/api/bank-connections');
      expect(ended).toEqual([]);
    });

    it('follows a run somebody else started', async () => {
      service.loadState(1);
      expectPoll(1).flush(syncState());
      expect(service.syncStates().has(1)).toBe(true);

      await tick(SYNC_POLL_MS);
      expectPoll(1).flush(syncState({ running: false }));
      httpMock.expectOne('/api/bank-connections').flush([bankConnection()]);
      expect(ended).toEqual([1]);
    });

    it('does not take the run before for the one just started', async () => {
      service.loadState(1);
      const before: TestRequest = expectPoll(1);
      service.startSync(1, {}).subscribe();
      httpMock
        .expectOne((r) => r.method === 'POST' && r.url === '/api/bank-connections/1/sync')
        .flush({ run_id: 8 });

      expect(before.cancelled).toBe(true);
      expect(service.syncStates().has(1)).toBe(true);
      await tick(0);
      expectPoll(1).flush(syncState({ running: false }));
      httpMock.expectOne('/api/bank-connections').flush([bankConnection()]);
    });

    it('says why the state could not be loaded, until it is', () => {
      service.loadState(1);
      expectPoll(1).flush('boom', serverError(TRACE_ID_A));
      expect(service.stateFailures().get(1)?.traceId).toBe(TRACE_ID_A);

      service.loadState(1);
      expectPoll(1).flush(syncState({ running: false }));
      expect(service.stateFailures().has(1)).toBe(false);
    });

    it('keeps the messages when following a run fails', async () => {
      service.watch(1);
      await tick(0);
      expectPoll(1).flush(syncState({ messages: MESSAGES }));
      await tick(SYNC_POLL_MS);
      expectPoll(1).flush('boom', serverError(TRACE_ID_A));
      httpMock.expectOne('/api/bank-connections').flush([bankConnection()]);

      expect(service.latestStates().get(1)).toMatchObject({ running: false, messages: MESSAGES });
      expect(service.stateFailures().get(1)?.traceId).toBe(TRACE_ID_A);
    });

    it('never asks for a viewer', () => {
      meStub().role.set('viewer');
      service.loadState(1);
      httpMock.expectNone('/api/bank-connections/1/sync');
    });

    it('drops a TAN answer that arrives after the role was lost', async () => {
      service.watch(1);
      await tick(0);
      expectPoll(1).flush(syncState());
      service.answerTan(1, { tan: '1' }).subscribe();
      const answer: TestRequest = httpMock.expectOne('/api/bank-connections/1/sync/tan');
      meStub().role.set('viewer');
      TestBed.tick();
      answer.flush(syncState());
      await tick(SYNC_POLL_MS);

      httpMock.expectNone('/api/bank-connections/1/sync');
      expect(service.latestStates().size).toBe(0);
    });

    it('brings nothing back of a removed connection', async () => {
      service.watch(1);
      await tick(0);
      expectPoll(1).flush(syncState());
      service.answerTan(1, { tan: '1' }).subscribe();
      service.startSync(1, {}).subscribe();
      const answer: TestRequest = httpMock.expectOne('/api/bank-connections/1/sync/tan');
      const start: TestRequest = httpMock.expectOne('/api/bank-connections/1/sync');

      service.forget(1);
      answer.flush(syncState());
      start.flush({ run_id: 8 });
      service.loadState(1);
      await tick(SYNC_POLL_MS);

      httpMock.expectNone('/api/bank-connections/1/sync');
      expect(service.latestStates().size).toBe(0);
    });
  });
});
