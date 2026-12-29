import { signal, type WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LocaleService } from '../../../core/services/locale.service';
import { AboutStore } from '../about.store';
import { RELEASE_NOTES, type ReleaseNotes } from '../release-notes';
import { ReleaseNotesTabComponent } from './release-notes-tab.component';

const NOTES: ReleaseNotes = {
  en: [
    {
      version: '0.2.0',
      date: '2027-02-14',
      sections: [
        { category: 'features', items: ['Two'] },
        { category: 'bugfixes', items: ['Three'] },
      ],
    },
    { version: '0.1.0', date: '2026-12-28', sections: [{ category: 'changes', items: ['One'] }] },
  ],
  de: [
    {
      version: '0.2.0',
      date: '2027-02-14',
      sections: [
        { category: 'features', items: ['Zwei'] },
        { category: 'bugfixes', items: ['Drei'] },
      ],
    },
    { version: '0.1.0', date: '2026-12-28', sections: [{ category: 'changes', items: ['Eins'] }] },
  ],
};

describe('ReleaseNotesTabComponent', () => {
  let releasedVersion: WritableSignal<string | null>;

  function render(notes: ReleaseNotes): ComponentFixture<ReleaseNotesTabComponent> {
    releasedVersion = signal<string | null>(null);
    TestBed.configureTestingModule({
      imports: [ReleaseNotesTabComponent],
      providers: [
        provideRouter([]),
        { provide: RELEASE_NOTES, useValue: notes },
        { provide: AboutStore, useValue: { releasedVersion } },
      ],
    });
    TestBed.inject(LocaleService).locale.set('en');
    const fixture: ComponentFixture<ReleaseNotesTabComponent> =
      TestBed.createComponent(ReleaseNotesTabComponent);
    fixture.detectChanges();
    return fixture;
  }

  function texts(fixture: ComponentFixture<unknown>, selector: string): string[] {
    return Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll(selector),
      (element: Element): string => (element.textContent ?? '').trim(),
    );
  }

  it('says that there are no notes before the first release', () => {
    const fixture: ComponentFixture<ReleaseNotesTabComponent> = render({ en: [], de: [] });

    expect(texts(fixture, '.release-notes-tab__empty')).toEqual([
      'There are no release notes yet. They start with the first release.',
    ]);
  });

  it('lists the releases in the order of the file, in the current language', () => {
    const fixture: ComponentFixture<ReleaseNotesTabComponent> = render(NOTES);

    expect(texts(fixture, 'h2')).toEqual(['0.2.0', '0.1.0']);
    expect(texts(fixture, 'time')).toEqual(['February 14, 2027', 'December 28, 2026']);
    expect(texts(fixture, 'h3')).toEqual(['Features', 'Bugfixes', 'Changes']);
    expect(texts(fixture, 'li')).toEqual(['Two', 'Three', 'One']);

    TestBed.inject(LocaleService).locale.set('de');
    fixture.detectChanges();

    expect(texts(fixture, 'h3')).toEqual(['Neu', 'Fehlerbehebungen', 'Änderungen']);
    expect(texts(fixture, 'li')).toEqual(['Zwei', 'Drei', 'Eins']);
  });

  it('marks the released version that runs, and none otherwise', () => {
    const fixture: ComponentFixture<ReleaseNotesTabComponent> = render(NOTES);
    expect(texts(fixture, '.release-notes-tab__running')).toEqual([]);

    releasedVersion.set('0.1.0');
    fixture.detectChanges();

    expect(texts(fixture, '.release-notes-tab__running')).toEqual(['Running version']);
    expect(texts(fixture, 'section:has(.release-notes-tab__running) h2')).toEqual(['0.1.0']);
  });
});
