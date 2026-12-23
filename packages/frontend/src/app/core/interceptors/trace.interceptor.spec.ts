import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { MockInstance } from 'vitest';
import { TRACE_ID_A, serverError } from '../utils/testing/traced-response';
import { traceInterceptor } from './trace.interceptor';

const HEADER: RegExp = /^00-(?!0{32})[0-9a-f]{32}-(?!0{16})[0-9a-f]{16}-01$/;

describe('traceInterceptor', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let info: MockInstance;
  let error: MockInstance;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([traceInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
    info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => httpMock.verify());

  function sentHeader(request: TestRequest): string {
    const header: string | null = request.request.headers.get('traceparent');
    if (header === null) throw new Error('no traceparent sent');
    return header;
  }

  it('sends a fresh traceparent with every request and every resubscription', () => {
    const accounts = http.get('/api/accounts');
    accounts.subscribe();
    accounts.subscribe();

    const headers: string[] = httpMock.match('/api/accounts').map(sentHeader);
    expect(headers).toHaveLength(2);
    for (const header of headers) expect(header).toMatch(HEADER);
    expect(new Set(headers.map((header: string) => header.split('-')[1])).size).toBe(2);
  });

  it.each(['https://example.com/api/me', '/assets/logo.svg'])('leaves %s alone', (url: string) => {
    http.get(url).subscribe({ error: () => undefined });
    const request: TestRequest = httpMock.expectOne(url);
    expect(request.request.headers.has('traceparent')).toBe(false);
    request.flush('x', serverError());
    expect(info).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('logs a failed call once, with the backend trace id and nothing confidential', () => {
    let received: unknown;
    http
      .post('/api/user/database?pin=query-secret', { password: 'body-secret' })
      .subscribe({ error: (failure: unknown) => (received = failure) });

    httpMock
      .expectOne('/api/user/database?pin=query-secret')
      .flush({ error: 'response-secret' }, serverError(TRACE_ID_A));

    expect(received).toMatchObject({ status: 500, error: { error: 'response-secret' } });
    expect(info).not.toHaveBeenCalled();
    expect(error.mock.calls).toEqual([
      [
        {
          time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
          level: 'error',
          traceId: TRACE_ID_A,
          msg: 'Request failed',
          method: 'POST',
          path: '/api/user/database',
          status: 500,
        },
      ],
    ]);
    expect(JSON.stringify(error.mock.calls)).not.toContain('secret');
  });

  it('logs a 4xx as info, with the sent id when the answer has none', () => {
    http.get('/api/me').subscribe({ error: () => undefined });
    const request: TestRequest = httpMock.expectOne('/api/me');
    request.flush(null, { status: 401, statusText: 'Unauthorized' });

    expect(error).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        level: 'info',
        status: 401,
        traceId: sentHeader(request).split('-')[1],
      }),
    );
  });

  it('logs a network failure as error', () => {
    http.get('/api/me').subscribe({ error: () => undefined });
    httpMock.expectOne('/api/me').error(new ProgressEvent('error'));
    expect(error).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 0 }));
  });

  it('logs nothing for a success or a cancelled request', () => {
    http.get('/api/accounts').subscribe();
    httpMock.expectOne('/api/accounts').flush([]);
    http.get('/api/me').subscribe().unsubscribe();
    expect(httpMock.expectOne('/api/me').cancelled).toBe(true);

    expect(info).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});
