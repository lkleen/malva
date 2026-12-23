import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TRACE_ID_A, TRACE_ID_B, serverError } from '../utils/testing/traced-response';
import { TaxDataService } from './tax-data.service';
import { TaxTagsService } from './tax-tags.service';

describe('TaxDataService', () => {
  let service: TaxDataService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(TaxDataService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('asks once for views opening at the same time, and not again when loaded', () => {
    service.ensureLoaded();
    service.ensureLoaded();
    httpMock.expectOne('/api/tax-tags').flush([]);
    httpMock.expectOne('/api/tax-sections').flush([]);
    service.ensureLoaded();
    expect(service.error()).toBeNull();
  });

  it('keeps the failure until the next view retries what is missing', () => {
    service.ensureLoaded();
    httpMock.expectOne('/api/tax-tags').flush('boom', serverError(TRACE_ID_A));
    httpMock.expectOne('/api/tax-sections').flush([]);
    expect(service.tagsError()).toEqual({ traceId: TRACE_ID_A });
    expect(service.sectionsError()).toBeNull();
    expect(service.error()).toEqual({ traceId: TRACE_ID_A });

    service.ensureLoaded();
    expect(service.error()).toBeNull();
    httpMock.expectOne('/api/tax-tags').flush([]);
    expect(TestBed.inject(TaxTagsService).tags()).not.toBeNull();
  });

  it('drops the answer of a request that was replaced by a reload', () => {
    service.reloadTags();
    service.reloadTags();
    const [stale, fresh] = httpMock.match('/api/tax-tags');
    expect(stale?.cancelled).toBe(true);
    fresh?.flush('boom', serverError(TRACE_ID_B));
    expect(service.tagsError()).toEqual({ traceId: TRACE_ID_B });
  });
});
