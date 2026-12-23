import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { StatementSummary } from '@malva/shared/contracts/statements';
import { CamtImportComponent } from './camt-import.component';
import { TRACE_ID_A, TRACE_ID_B, serverError } from '../../../core/utils/testing/traced-response';

const SUMMARY: StatementSummary = {
  file: 'a.xml',
  iban: 'DE02120300000000202051',
  account: { kind: 'existing', id: 7 },
  kind: 'statement',
  from: '2026-11-01',
  to: '2026-11-30',
  entries: 10,
  new: 4,
  duplicates: 6,
  pending: 0,
};

describe('CamtImportComponent', () => {
  let fixture: ComponentFixture<CamtImportComponent>;
  let httpMock: HttpTestingController;
  let el: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [CamtImportComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CamtImportComponent);
    fixture.detectChanges();
    httpMock.expectOne('/api/accounts').flush([
      {
        id: 7,
        label: 'Giro',
        holder_name: 'Max',
        iban: 'DE02120300000000202051',
        currency: 'EUR',
        balance: 1,
        balance_date: null,
      },
    ]);
    fixture.detectChanges();
    el = fixture.nativeElement;
  });

  afterEach(() => httpMock.verify());

  async function drop(names: readonly string[]): Promise<void> {
    const files: File[] = names.map((name: string) => new File(['<xml/>'], name));
    const event: Event = new Event('drop', { cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { files } });
    el.querySelector('.camt-import__drop')?.dispatchEvent(event);
    // `File.text()` resolves outside Angular's zone.
    await new Promise<void>((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  }

  function button(label: string): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(el.querySelectorAll('button')).find(
      (b: HTMLButtonElement) => (b.textContent ?? '').includes(label),
    );
    if (!found) throw new Error(`no button ${label}`);
    return found;
  }

  it('previews automatically and imports', async () => {
    await drop(['a.xml']);
    const preview = httpMock.expectOne('/api/import/camt/preview');
    expect(preview.request.body).toEqual({ files: [{ name: 'a.xml', xml: '<xml/>' }] });
    preview.flush({ statements: [SUMMARY] });
    fixture.detectChanges();
    expect(el.textContent).toContain('Giro (DE02120300000000202051)');
    expect(button('Import').disabled).toBe(false);

    button('Import').click();
    httpMock.expectOne('/api/import/camt').flush({ statements: [SUMMARY], createdAccounts: 1 });
    fixture.detectChanges();
    expect(el.querySelector('.app-form__notice--ok')?.textContent).toContain('Imported 4');
  });

  it('shows "New account" and disables import when nothing is new', async () => {
    await drop(['a.xml']);
    httpMock.expectOne('/api/import/camt/preview').flush({
      statements: [{ ...SUMMARY, account: { kind: 'create' }, new: 0, duplicates: 10 }],
    });
    fixture.detectChanges();
    expect(el.textContent).toContain('New account');
    expect(button('Import').disabled).toBe(true);
  });

  it('drops the answer of an outdated preview', async () => {
    await drop(['a.xml']);
    const first = httpMock.expectOne('/api/import/camt/preview');
    await drop(['b.xml']);
    first.flush({ statements: [SUMMARY] });
    fixture.detectChanges();
    expect(el.querySelector('table')).toBeNull();
    httpMock.expectOne('/api/import/camt/preview').flush({ statements: [] });
  });

  it('maps an error code to its message and file name', async () => {
    await drop(['bad.xml']);
    httpMock
      .expectOne('/api/import/camt/preview')
      .flush({ error: 'invalid-xml', file: 'bad.xml' }, { status: 400, statusText: 'Bad' });
    fixture.detectChanges();
    const notice: string = el.querySelector('.app-form__notice--danger')?.textContent ?? '';
    expect(notice).toContain('not valid XML');
    expect(notice).toContain('bad.xml');
  });

  it('falls back to the generic message for an unknown failure', async () => {
    await drop(['a.xml']);
    httpMock
      .expectOne('/api/import/camt/preview')
      .flush('boom', { status: 500, statusText: 'Server' });
    fixture.detectChanges();
    expect(el.querySelector('.app-form__notice--danger')?.textContent).toContain(
      'could not be checked',
    );
  });

  it('says that the files are too large to send together', async () => {
    await drop(['a.xml']);
    httpMock
      .expectOne('/api/import/camt/preview')
      .flush('boom', { status: 413, statusText: 'Too Large' });
    fixture.detectChanges();
    expect(el.querySelector('.app-form__notice--danger')?.textContent).toContain(
      'too large to send together',
    );
  });

  it('refuses more than 20 files', async () => {
    await drop(Array.from({ length: 21 }, (_: unknown, i: number) => `${i}.xml`));
    expect(el.querySelector('.app-form__notice--danger')?.textContent).toContain('at most 20');
  });

  it('shows the trace id of the latest failed preview only', async () => {
    const fail = async (traceId?: string): Promise<string> => {
      await drop(['a.xml']);
      httpMock.expectOne('/api/import/camt/preview').flush('boom', serverError(traceId));
      fixture.detectChanges();
      return el.querySelector('.app-form__notice--danger')?.textContent ?? '';
    };

    expect(await fail(TRACE_ID_A)).toContain(TRACE_ID_A);
    const second: string = await fail(TRACE_ID_B);
    expect(second).toContain(TRACE_ID_B);
    expect(second).not.toContain(TRACE_ID_A);
    await fail();
    expect(el.querySelector('.trace-id')).toBeNull();
  });
});
