import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { HibiscusContents, ImportStatus } from '@malva/shared/contracts/import';
import { MeService } from '../../../core/services/me.service';
import { HibiscusImportComponent } from './hibiscus-import.component';
import { TRACE_ID_A, TRACE_ID_B, serverError } from '../../../core/utils/testing/traced-response';

const CONTENTS: HibiscusContents = {
  accounts: 2,
  transactions: 345,
  categories: 12,
  taxSections: true,
  taxTags: false,
  settings: false,
};

describe('HibiscusImportComponent', () => {
  let fixture: ComponentFixture<HibiscusImportComponent>;
  let httpMock: HttpTestingController;
  let el: HTMLElement;

  function setup(local: boolean, status: ImportStatus, skippable = false): void {
    TestBed.configureTestingModule({
      imports: [HibiscusImportComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MeService, useValue: { isLocal: signal(local) } },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(HibiscusImportComponent);
    fixture.componentRef.setInput('skippable', skippable);
    fixture.detectChanges();
    httpMock.expectOne('/api/import/status').flush(status);
    if (!local) {
      httpMock
        .expectOne('/api/user/database')
        .flush({ database: null, allowedHosts: ['db.example', 'db2:3307'] });
    }
    fixture.detectChanges();
    el = fixture.nativeElement;
  }

  function type(id: string, value: string): void {
    const input = el.querySelector<HTMLInputElement>(`#${id}`);
    if (input === null) throw new Error(`no #${id}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function button(label: string): HTMLButtonElement {
    const found = Array.from(el.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes(label),
    );
    if (!found) throw new Error(`no button ${label}`);
    return found;
  }

  function fillAndTest(): void {
    type('import-host', 'db.example');
    type('import-user', 'hib');
    button('Test connection').click();
    fixture.detectChanges();
  }

  afterEach(() => httpMock.verify());

  it('disables the form with a note while the database is not empty', () => {
    setup(false, { available: false, reason: 'not-empty' });
    expect(el.textContent).toContain('only available while your Malva database is empty');
    expect(el.querySelector<HTMLFieldSetElement>('.hibiscus-import__fieldset')?.disabled).toBe(
      true,
    );
    expect(button('Test connection').disabled).toBe(true);
    expect(button('Import').disabled).toBe(true);
  });

  it('notes that the demo cannot import', () => {
    setup(false, { available: false, reason: 'demo-mode' });
    expect(el.textContent).toContain('demo');
    expect(button('Import').disabled).toBe(true);
  });

  it('defaults the local form and offers the allowed hosts otherwise', () => {
    setup(true, { available: true, reason: null });
    expect(el.querySelector<HTMLInputElement>('#import-host')?.value).toBe('127.0.0.1');
    expect(el.querySelector<HTMLInputElement>('#import-port')?.value).toBe('3306');
    expect(el.querySelector<HTMLInputElement>('#import-name')?.value).toBe('hibiscus');
    TestBed.resetTestingModule();
    setup(false, { available: true, reason: null });
    expect(el.querySelectorAll('#import-host-options option')).toHaveLength(2);
    expect(el.querySelector<HTMLInputElement>('#import-host')?.value).toBe('');
  });

  it('shows the counts of a successful test and enables the import', () => {
    setup(false, { available: true, reason: null });
    expect(button('Import').disabled).toBe(true);
    fillAndTest();
    const req = httpMock.expectOne('/api/import/hibiscus/test');
    expect(req.request.body).toEqual({
      host: 'db.example',
      port: 3306,
      name: 'hibiscus',
      user: 'hib',
      password: '',
    });
    req.flush({ ok: true, contents: CONTENTS, error: null });
    fixture.detectChanges();
    expect(el.querySelector('.hibiscus-import__counts')?.textContent).toContain('345');
    expect(el.textContent).toContain('earlier Malva will be imported too');
    expect(button('Import').disabled).toBe(false);
    // Editing a field invalidates the test.
    type('import-name', 'other');
    expect(button('Import').disabled).toBe(true);
  });

  it('shows a failed test without enabling the import', () => {
    setup(false, { available: true, reason: null });
    fillAndTest();
    httpMock
      .expectOne('/api/import/hibiscus/test')
      .flush({ ok: false, contents: null, error: 'Access denied' });
    fixture.detectChanges();
    expect(el.textContent).toContain('Access denied');
    expect(button('Import').disabled).toBe(true);
  });

  it('imports and shows the summary with skipped references', () => {
    setup(false, { available: true, reason: null });
    fillAndTest();
    httpMock
      .expectOne('/api/import/hibiscus/test')
      .flush({ ok: true, contents: CONTENTS, error: null });
    fixture.detectChanges();
    let done = 0;
    fixture.componentInstance.done.subscribe(() => (done += 1));
    button('Import').click();
    fixture.detectChanges();
    expect(button('Importing…').disabled).toBe(true);
    httpMock.expectOne('/api/import/hibiscus').flush({
      accounts: 2,
      transactions: 345,
      categories: 12,
      taxSections: 3,
      taxTags: 0,
      settings: 0,
      skippedReferences: 4,
    });
    fixture.detectChanges();
    expect(el.textContent).toContain('Import finished');
    expect(el.textContent).toContain('345');
    expect(el.textContent).toContain('4 references');
    button('Go to the overview').click();
    expect(done).toBe(1);
  });

  it('omits the skipped note when nothing was skipped', () => {
    setup(false, { available: true, reason: null });
    fillAndTest();
    httpMock
      .expectOne('/api/import/hibiscus/test')
      .flush({ ok: true, contents: CONTENTS, error: null });
    fixture.detectChanges();
    button('Import').click();
    httpMock.expectOne('/api/import/hibiscus').flush({
      accounts: 1,
      transactions: 1,
      categories: 1,
      taxSections: 0,
      taxTags: 0,
      settings: 0,
      skippedReferences: 0,
    });
    fixture.detectChanges();
    expect(el.textContent).not.toContain('references');
  });

  it.each([
    [409, { error: 'busy' }, 'already running'],
    [409, { error: 'not-empty' }, 'only available while your Malva database is empty'],
    [400, { error: 'host-not-allowed' }, 'not allowed'],
    [400, { error: 'source-failed', message: 'Unknown table' }, 'Unknown table'],
    [500, null, 'The import failed'],
  ])('maps an import failure (%i %j) to a friendly text', (status, body, text) => {
    setup(false, { available: true, reason: null });
    fillAndTest();
    httpMock
      .expectOne('/api/import/hibiscus/test')
      .flush({ ok: true, contents: CONTENTS, error: null });
    fixture.detectChanges();
    button('Import').click();
    httpMock.expectOne('/api/import/hibiscus').flush(body, { status, statusText: 'x' });
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain(text);
  });

  it('emits skipped from "Start empty" only when skippable', () => {
    setup(false, { available: true, reason: null }, true);
    let skipped = 0;
    fixture.componentInstance.skipped.subscribe(() => (skipped += 1));
    button('Start empty').click();
    expect(skipped).toBe(1);
    TestBed.resetTestingModule();
    setup(false, { available: true, reason: null }, false);
    expect(el.textContent).not.toContain('Start empty');
  });

  function alertText(): string {
    return el.querySelector('[role="alert"]')?.textContent ?? '';
  }

  it('shows the trace id under a load error', () => {
    TestBed.configureTestingModule({
      imports: [HibiscusImportComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MeService, useValue: { isLocal: signal(true) } },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(HibiscusImportComponent);
    el = fixture.nativeElement;
    fixture.detectChanges();
    httpMock.expectOne('/api/import/status').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();
    expect(alertText()).toContain(TRACE_ID_A);
  });

  it('shows the trace id of a failed test, then that of a failed import', () => {
    setup(false, { available: true, reason: null });
    fillAndTest();
    httpMock.expectOne('/api/import/hibiscus/test').flush('boom', serverError(TRACE_ID_A));
    fixture.detectChanges();
    expect(alertText()).toContain(TRACE_ID_A);

    button('Test connection').click();
    fixture.detectChanges();
    httpMock
      .expectOne('/api/import/hibiscus/test')
      .flush({ ok: true, contents: CONTENTS, error: null });
    fixture.detectChanges();
    button('Import').click();
    fixture.detectChanges();
    httpMock.expectOne('/api/import/hibiscus').flush('boom', serverError(TRACE_ID_B));
    fixture.detectChanges();
    expect(alertText()).toContain(TRACE_ID_B);
    expect(el.textContent).not.toContain(TRACE_ID_A);
  });

  it('shows no trace id for a test that answered ok:false', () => {
    setup(false, { available: true, reason: null });
    fillAndTest();
    httpMock
      .expectOne('/api/import/hibiscus/test')
      .flush({ ok: false, contents: null, error: 'Access denied' });
    fixture.detectChanges();
    expect(el.querySelector('.trace-id')).toBeNull();
  });
});
