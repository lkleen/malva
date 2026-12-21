import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { LoggerService } from '../services/logger.service';
import { traceInterceptor } from './trace.interceptor';

const TRACEPARENT: RegExp = /^00-([0-9a-f]{32})-[0-9a-f]{16}-01$/;

describe('traceInterceptor', () => {
  const logger: { error: ReturnType<typeof vi.fn>; info: ReturnType<typeof vi.fn> } = {
    error: vi.fn(),
    info: vi.fn(),
  };
  let http: HttpClient;
  let controller: HttpTestingController;

  beforeEach(() => {
    logger.error.mockReset();
    logger.info.mockReset();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([traceInterceptor])),
        provideHttpClientTesting(),
        { provide: LoggerService, useValue: logger },
      ],
    });
    http = TestBed.inject(HttpClient);
    controller = TestBed.inject(HttpTestingController);
  });

  afterEach(() => controller.verify());

  it('adds a traceparent header to /api requests', () => {
    http.get('/api/me').subscribe();

    const request: TestRequest = controller.expectOne('/api/me');
    expect(request.request.headers.get('traceparent')).toMatch(TRACEPARENT);
    request.flush({});
  });

  it('leaves other URLs untouched', () => {
    http.get('/assets/i18n/en.json').subscribe();

    const request: TestRequest = controller.expectOne('/assets/i18n/en.json');
    expect(request.request.headers.has('traceparent')).toBe(false);
    request.flush({});
  });

  it.each([
    [500, 'error'],
    [0, 'error'],
    [404, 'info'],
    [409, 'info'],
  ] as const)(
    'logs a failed request with status %i as %s with the sent trace id and rethrows',
    (status, level) => {
      let thrown: unknown = null;
      http.get('/api/accounts').subscribe({ error: (error: unknown) => (thrown = error) });

      const request: TestRequest = controller.expectOne('/api/accounts');
      const traceId: string = TRACEPARENT.exec(
        request.request.headers.get('traceparent') ?? '',
      )![1]!;
      if (status === 0) request.error(new ProgressEvent('error'));
      else request.flush('x', { status, statusText: 'x' });

      expect(thrown).not.toBeNull();
      const other: 'error' | 'info' = level === 'error' ? 'info' : 'error';
      expect(logger[other]).not.toHaveBeenCalled();
      expect(logger[level]).toHaveBeenCalledWith('HTTP request failed', {
        traceId,
        method: 'GET',
        url: '/api/accounts',
        status,
      });
    },
  );
});
