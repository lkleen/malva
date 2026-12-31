import { Dialog } from '@angular/cdk/dialog';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { NgZone, signal, type WritableSignal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type {
  TaxSection,
  TaxSectionCode,
  TaxSectionUpdateRequest,
  TaxTagCode,
} from '@malva/shared/contracts/tax-tags';
import { EMPTY, Subject, of, throwError, type Observable } from 'rxjs';
import { TaxDataService } from '../../../core/services/tax-data.service';
import { TaxSectionsService } from '../../../core/services/tax-sections.service';
import { TaxTagsService } from '../../../core/services/tax-tags.service';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { TaxSectionEditor } from './tax-section-editor';
import { TaxSectionsPanelComponent } from './tax-sections-panel.component';
import { TRACE_ID_A, TRACE_ID_B, traceparentOf } from '../../../core/utils/testing/traced-response';
import { meStub, provideMe } from '../../panels/testing/me-stub';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function section(code: string, name: string): TaxSection {
  return {
    code,
    name,
    form: 'Anlage N',
    belongs: null,
    excludes: null,
    receipts: null,
    note: null,
  };
}

function conflict(kind: string, traceId?: string): HttpErrorResponse {
  return new HttpErrorResponse({
    status: 409,
    error: { error: kind },
    headers: new HttpHeaders(traceId === undefined ? {} : traceparentOf(traceId)),
  });
}

describe('TaxSectionsPanelComponent', () => {
  let sections: WritableSignal<readonly TaxSection[] | null>;
  let tags: WritableSignal<ReadonlyMap<number, TaxTagCode> | null>;
  let create: ReturnType<typeof vi.fn<(s: TaxSection) => Observable<TaxSection>>>;
  let update: ReturnType<
    typeof vi.fn<(code: TaxSectionCode, request: TaxSectionUpdateRequest) => Observable<void>>
  >;
  let remove: ReturnType<typeof vi.fn<(code: TaxSectionCode) => Observable<void>>>;
  let load: ReturnType<typeof vi.fn<() => Observable<void>>>;
  let loadTags: ReturnType<typeof vi.fn<() => Observable<void>>>;
  let fixture: ComponentFixture<TaxSectionsPanelComponent>;

  beforeEach(() => {
    installMutationObserverMock();
    sections = signal<readonly TaxSection[] | null>([
      section('St-VA', 'Insurance'),
      section('St-WK', 'Work costs'),
    ]);
    tags = signal<ReadonlyMap<number, TaxTagCode> | null>(
      new Map<number, TaxTagCode>([
        [1, 'St-WK'],
        [2, 'St-WK'],
        [3, 'St-0'],
      ]),
    );
    create = vi.fn<(s: TaxSection) => Observable<TaxSection>>();
    update = vi.fn<(code: TaxSectionCode, request: TaxSectionUpdateRequest) => Observable<void>>();
    remove = vi.fn<(code: TaxSectionCode) => Observable<void>>();
    load = vi.fn<() => Observable<void>>(() => EMPTY);
    loadTags = vi.fn<() => Observable<void>>(() => EMPTY);
    TestBed.configureTestingModule({
      providers: [
        TaxSectionEditor,
        provideMe(),
        { provide: TaxTagsService, useValue: { tags, load: loadTags } },
        { provide: TaxSectionsService, useValue: { sections, load, create, update, remove } },
      ],
    });
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  /** Renders inside the zone, as the app does. */
  function render(): void {
    TestBed.inject(NgZone).run((): void => TestBed.tick());
  }

  async function settle(): Promise<void> {
    render();
    await wait(20);
    render();
  }

  async function open(): Promise<void> {
    // The view asks for the data.
    TestBed.inject(TaxDataService).ensureLoaded();
    fixture = TestBed.createComponent(TaxSectionsPanelComponent);
    // Rendered together with everything else, as in the app; the focus depends on that order.
    fixture.autoDetectChanges();
    document.body.append(fixture.nativeElement as HTMLElement);
    await settle();
  }

  function dialog(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function question(): HTMLElement | null {
    return document.querySelector('app-unsaved-dialog');
  }

  function button(label: string, root: HTMLElement = dialog()): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(
      root.querySelectorAll<HTMLButtonElement>('button'),
    ).find((el: HTMLButtonElement) => el.textContent?.trim() === label);
    if (!found) throw new Error(`button "${label}" not rendered`);
    return found;
  }

  function head(code: string): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(
      dialog().querySelectorAll<HTMLButtonElement>('.tax-sections__head'),
    ).find(
      (el: HTMLButtonElement) => el.querySelector('app-tax-code')?.textContent?.trim() === code,
    );
    if (!found) throw new Error(`row "${code}" not rendered`);
    return found;
  }

  function field(id: string): HTMLInputElement {
    const el: HTMLInputElement | null = dialog().querySelector<HTMLInputElement>(`#${id}`);
    if (!el) throw new Error(`field #${id} not rendered`);
    return el;
  }

  async function type(id: string, value: string): Promise<void> {
    const el: HTMLInputElement = field(id);
    el.value = value;
    el.dispatchEvent(new Event('input'));
    await settle();
  }

  async function click(el: HTMLButtonElement): Promise<void> {
    el.click();
    await settle();
  }

  function text(): string {
    return dialog().textContent ?? '';
  }

  it('lists the sections with their usage, all collapsed', async () => {
    await open();

    expect(head('St-WK').getAttribute('aria-expanded')).toBe('false');
    expect(head('St-WK').textContent).toContain('Used: 2');
    expect(head('St-VA').textContent).toContain('Used: 0');
    expect(dialog().querySelector('.tax-sections__editor')).toBeNull();
  });

  it('opens a row, saves the edit over the section it started from', async () => {
    update.mockReturnValue(of(undefined));
    await open();
    await click(head('St-WK'));

    expect(head('St-WK').getAttribute('aria-expanded')).toBe('true');
    expect(field('tax-section-name').value).toBe('Work costs');
    expect(text()).toContain('Used by 2 categories.');
    expect(button('Save changes').disabled).toBe(true);

    await type('tax-section-name', 'Work expenses');
    await type('tax-section-note', 'Keep it short');
    await click(button('Save changes'));

    expect(update).toHaveBeenCalledWith('St-WK', {
      expected: section('St-WK', 'Work costs'),
      next: { ...section('St-WK', 'Work expenses'), note: 'Keep it short' },
    });
    expect(button('Saved').disabled).toBe(true);
  });

  it('creates a new section from an unsaved row at the top', async () => {
    const stored: TaxSection = { ...section('St-KI', 'Childcare'), form: 'Anlage Kind' };
    create.mockReturnValue(of(stored));
    await open();
    await click(button('New section'));

    const heads: HTMLButtonElement[] = Array.from(
      dialog().querySelectorAll<HTMLButtonElement>('.tax-sections__head'),
    );
    expect(heads).toHaveLength(3);
    expect(heads[0].textContent).toContain('unsaved');
    expect(document.activeElement).toBe(field('tax-section-code'));

    await type('tax-section-code', 'St-KI');
    await type('tax-section-name', 'Childcare');
    await type('tax-section-form', 'Anlage Kind');
    await click(button('Create section'));

    expect(create).toHaveBeenCalledWith(stored);
  });

  it('validates the code: pattern, St-0 and codes already taken', async () => {
    await open();
    await click(head('St-VA'));

    await type('tax-section-code', 'St 1');
    expect(text()).toContain('Use up to 16 letters, digits or hyphens.');
    await type('tax-section-code', 'St-0');
    expect(text()).toContain('St-0 is reserved');
    await type('tax-section-code', 'St-WK');
    expect(text()).toContain('Another section already uses this code.');
    expect(button('Save changes').disabled).toBe(true);

    await type('tax-section-code', 'St-VS');
    expect(button('Save changes').disabled).toBe(false);
  });

  it('shows the server duplicate on the code field', async () => {
    update.mockReturnValue(throwError(() => conflict('duplicate')));
    await open();
    await click(head('St-VA'));
    await type('tax-section-code', 'St-XY');
    await click(button('Save changes'));

    expect(dialog().querySelector('#tax-section-code-error')?.textContent).toContain(
      'Another section already uses this code.',
    );
  });

  it('explains a delete refused because categories still use the section', async () => {
    remove.mockReturnValue(throwError(() => conflict('in-use')));
    await open();
    await click(head('St-WK'));
    await click(button('Delete'));

    expect(remove).toHaveBeenCalledWith('St-WK');
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(
      'Used by 2 categories. Retag them first.',
    );
    expect(head('St-WK').getAttribute('aria-expanded')).toBe('true');
  });

  it('on a conflict loads the latest version and reopens the row with it', async () => {
    update.mockReturnValue(throwError(() => conflict('conflict')));
    const reload: Subject<void> = new Subject<void>();
    load.mockReturnValue(reload);
    await open();
    await click(head('St-WK'));
    await type('tax-section-name', 'Mine');
    await click(button('Save changes'));

    expect(text()).toContain('This section was changed elsewhere.');
    expect(button('Save changes').disabled).toBe(true);
    expect(dialog().textContent).not.toContain('Overwrite');

    await click(button('Load latest'));
    sections.set([section('St-VA', 'Insurance'), section('St-WK', 'Theirs')]);
    reload.next();
    reload.complete();
    await settle();

    expect(load).toHaveBeenCalledTimes(1);
    expect(head('St-WK').getAttribute('aria-expanded')).toBe('true');
    expect(field('tax-section-name').value).toBe('Theirs');
    expect(text()).not.toContain('This section was changed elsewhere.');
  });

  it('asks before leaving a row with unsaved changes', async () => {
    await open();
    await click(head('St-WK'));
    await type('tax-section-name', 'Changed');
    await click(head('St-VA'));

    expect(question()?.textContent).toContain('Changed');
    await click(button('Keep editing', question() as HTMLElement));
    expect(head('St-WK').getAttribute('aria-expanded')).toBe('true');
    expect(field('tax-section-name').value).toBe('Changed');

    await click(head('St-VA'));
    await click(button('Discard', question() as HTMLElement));
    expect(head('St-VA').getAttribute('aria-expanded')).toBe('true');
    expect(field('tax-section-name').value).toBe('Insurance');
  });

  it('saves from the question and goes on', async () => {
    update.mockReturnValue(of(undefined));
    await open();
    await click(head('St-WK'));
    await type('tax-section-name', 'Changed');
    await click(button('New section'));
    await click(button('Save', question() as HTMLElement));
    expect(update).toHaveBeenCalledTimes(1);
    await vi.waitFor((): void => {
      TestBed.tick();
      expect(document.activeElement).toBe(field('tax-section-code'));
    });
  });

  it('keeps unsaved input when the panel is closed and opened again', async () => {
    await open();
    await click(head('St-WK'));
    await type('tax-section-name', 'Changed');
    fixture.destroy();
    await open();
    expect(field('tax-section-name').value).toBe('Changed');
  });

  it('shows the server trace id under the duplicate code, and none for a browser check', async () => {
    update.mockReturnValue(throwError(() => conflict('duplicate', TRACE_ID_A)));
    await open();
    await click(head('St-VA'));
    await type('tax-section-code', 'St-WK');
    const problem = (): string =>
      dialog().querySelector('#tax-section-code-error')?.textContent ?? '';
    expect(problem()).not.toBe('');
    expect(dialog().querySelector('.trace-id')).toBeNull();

    await type('tax-section-code', 'St-XY');
    await click(button('Save changes'));
    expect(problem()).toContain(TRACE_ID_A);
  });

  it('replaces the trace id of a failed delete with the next one', async () => {
    remove.mockReturnValueOnce(throwError(() => conflict('in-use', TRACE_ID_A)));
    remove.mockReturnValueOnce(throwError(() => conflict('unknown', TRACE_ID_B)));
    await open();
    await click(head('St-WK'));
    const alert = (): string => dialog().querySelector('[role="alert"]')?.textContent ?? '';

    await click(button('Delete'));
    expect(alert()).toContain(TRACE_ID_A);
    await click(button('Delete'));
    expect(alert()).toContain(TRACE_ID_B);
    expect(alert()).not.toContain(TRACE_ID_A);
  });

  it('shows the trace id under the load error', async () => {
    sections.set(null);
    load.mockReturnValue(throwError(() => conflict('unknown', TRACE_ID_A)));
    await open();

    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(TRACE_ID_A);
  });

  it('says that the usage numbers are missing and still lists the sections', async () => {
    tags.set(null);
    loadTags.mockReturnValue(throwError(() => conflict('unknown', TRACE_ID_B)));
    await open();

    const alert: string = dialog().querySelector('[role="alert"]')?.textContent ?? '';
    expect(alert).toContain('Could not load how many categories use each section.');
    expect(alert).toContain(TRACE_ID_B);
    expect(dialog().querySelectorAll('.tax-sections__head')).toHaveLength(2);
  });

  describe('roles', () => {
    function labels(): (string | undefined)[] {
      return Array.from(dialog().querySelectorAll('button:not(.tax-sections__head)')).map(
        (el: Element): string | undefined => el.textContent?.trim(),
      );
    }

    it('shows a viewer the sections read-only', async () => {
      meStub().role.set('viewer');
      await open();
      await click(head('St-WK'));

      expect(field('tax-section-name').value).toBe('Work costs');
      expect(field('tax-section-name').readOnly).toBe(true);
      expect(labels()).toEqual([]);
    });

    it.each(['editor', 'owner'] as const)('lets an %s create, change and delete', async (role) => {
      meStub().role.set(role);
      await open();
      await click(head('St-WK'));

      expect(field('tax-section-name').readOnly).toBe(false);
      expect(labels()).toEqual(['New section', 'Delete', 'Cancel', 'Save changes']);
    });

    it('closes the edited row when the role is taken away', async () => {
      await open();
      await click(head('St-WK'));
      await type('tax-section-name', 'Changed');

      meStub().role.set('viewer');
      await settle();

      expect(dialog().querySelector('.tax-sections__editor')).toBeNull();
      expect(TestBed.inject(TaxSectionEditor).dirty()).toBe(false);
    });
  });
});
