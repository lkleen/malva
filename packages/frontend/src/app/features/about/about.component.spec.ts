import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { About, BuildState } from '@malva/shared/contracts/about';
import { LocaleService } from '../../core/services/locale.service';
import { TRACE_ID_A, serverError } from '../../core/utils/testing/traced-response';
import { AboutComponent } from './about.component';
import { RELEASE_NOTES, type ReleaseNotes } from './release-notes';

const COMMIT: string = 'f6c2999e7deb2ebd43b3b28006756d5d72a38bb1';
const REPOSITORY: string = 'https://github.com/lkleen/malva';

const NOTES: ReleaseNotes = {
  en: [
    { version: '0.1.0', date: '2026-12-28', sections: [{ category: 'features', items: ['One'] }] },
  ],
  de: [
    { version: '0.1.0', date: '2026-12-28', sections: [{ category: 'features', items: ['Eins'] }] },
  ],
};

describe('AboutComponent', () => {
  let fixture: ComponentFixture<AboutComponent>;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [AboutComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RELEASE_NOTES, useValue: NOTES },
      ],
    });
    TestBed.inject(LocaleService).locale.set('en');
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AboutComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    httpMock.verify();
  });

  function answer(about: About): void {
    httpMock.expectOne('/api/about').flush(about);
    fixture.detectChanges();
  }

  function text(selector: string): string | null {
    const found: HTMLElement | null = (fixture.nativeElement as HTMLElement).querySelector(
      selector,
    );
    return found ? (found.textContent ?? '').trim() : null;
  }

  function hrefs(): (string | null)[] {
    return Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('.external-link'),
      (link: Element): string | null => link.getAttribute('href'),
    );
  }

  it.each<[BuildState, string, string]>([
    ['release', 'Malva 0.1.0', 'Released on December 28, 2026'],
    ['commit', 'Malva 0.1.0.f6c2999', 'Unreleased build'],
    ['uncommitted', 'Malva 0.1.0.f6c2999+uncommitted', 'Unreleased build with uncommitted changes'],
  ])(
    'shows a %s build with links to its commit',
    (state: BuildState, version: string, description: string) => {
      answer({ version: '0.1.0', build: { state, commit: COMMIT } });

      expect(text('.about-version__number')).toBe(version);
      expect(text('.about-version__build')).toBe(description);
      expect(hrefs()).toEqual([
        `${REPOSITORY}/tree/${COMMIT}`,
        `${REPOSITORY}/blob/${COMMIT}/LICENSE`,
      ]);
    },
  );

  it('shows an unknown build with links to the repository', () => {
    answer({ version: '0.1.0', build: null });

    expect(text('.about-version__number')).toBe('Malva 0.1.0+unknown');
    expect(text('.about-version__build')).toBe('Unreleased build');
    expect(hrefs()).toEqual([REPOSITORY, `${REPOSITORY}/blob/main/LICENSE`]);
  });

  it('shows no line below a release without a notes entry', () => {
    answer({ version: '0.2.0', build: { state: 'release', commit: COMMIT } });

    expect(text('.about-version__build')).toBeNull();
  });

  it('opens external links in a new tab without handing over the window', () => {
    answer({ version: '0.1.0', build: null });

    const link: HTMLAnchorElement | null = (fixture.nativeElement as HTMLElement).querySelector(
      '.external-link',
    );
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('says that the version is loading', () => {
    expect(text('.about-version__build')).toBe('Loading the version…');
    answer({ version: '0.1.0', build: null });
  });

  it.each([
    [500, 'with an error (HTTP 500)'],
    [403, 'not on the list of allowed users'],
  ])('says why the version is unknown after HTTP %i', (status: number, message: string) => {
    httpMock
      .expectOne('/api/about')
      .flush('boom', { ...serverError(TRACE_ID_A), status, statusText: 'Error' });
    fixture.detectChanges();

    expect(text('.about-version__error')).toContain(message);
    expect(text('.trace-id__value')).toBe(TRACE_ID_A);
    expect(hrefs()).toEqual([REPOSITORY, `${REPOSITORY}/blob/main/LICENSE`]);
  });

  it('says that the server did not answer, without a trace id', () => {
    httpMock.expectOne('/api/about').error(new ProgressEvent('error'));
    fixture.detectChanges();

    expect(text('.about-version__error')).toContain('did not answer');
    expect(text('.trace-id')).toBeNull();
  });
});
