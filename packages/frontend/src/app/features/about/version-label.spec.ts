import type { About } from '@malva/shared/contracts/about';
import type { ReleaseNote } from './release-notes';
import {
  buildDescription,
  formatReleaseDate,
  licenseUrl,
  sourceUrl,
  versionLabel,
} from './version-label';

const COMMIT: string = 'f6c2999e7deb2ebd43b3b28006756d5d72a38bb1';

const NOTES: readonly ReleaseNote[] = [
  { version: '0.1.0', date: '2026-12-28', sections: [{ category: 'features', items: ['One'] }] },
];

const release: About = { version: '0.1.0', build: { state: 'release', commit: COMMIT } };
const commit: About = { version: '0.1.0', build: { state: 'commit', commit: COMMIT } };
const uncommitted: About = { version: '0.1.0', build: { state: 'uncommitted', commit: COMMIT } };
const unknown: About = { version: '0.1.0', build: null };

describe('versionLabel', () => {
  it.each([
    [release, '0.1.0', ''],
    [commit, '0.1.0.f6c2999', ''],
    [uncommitted, '0.1.0.f6c2999', '+uncommitted'],
    [unknown, '0.1.0', '+unknown'],
  ])('writes the version of %j', (about: About, main: string, suffix: string) => {
    expect(versionLabel(about)).toEqual({ main, suffix });
  });
});

describe('buildDescription', () => {
  it('dates a release from its notes entry', () => {
    expect(buildDescription(release, NOTES)).toEqual({
      key: 'about.build.released',
      date: '2026-12-28',
    });
  });

  it('says nothing about a release without a notes entry', () => {
    expect(buildDescription(release, [])).toBeNull();
  });

  it.each([
    [commit, 'about.build.commit'],
    [uncommitted, 'about.build.uncommitted'],
    [unknown, 'about.build.commit'],
  ])('describes %j', (about: About, key: string) => {
    expect(buildDescription(about, NOTES)).toEqual({ key });
  });
});

describe('formatReleaseDate', () => {
  it('writes the date out in the language of the locale', () => {
    expect(formatReleaseDate('2026-12-28', 'en')).toBe('December 28, 2026');
    expect(formatReleaseDate('2026-12-28', 'de')).toBe('28. Dezember 2026');
  });
});

describe('links', () => {
  it('leads to the running commit', () => {
    expect(sourceUrl(commit.build)).toBe(`https://github.com/lkleen/malva/tree/${COMMIT}`);
    expect(licenseUrl(commit.build)).toBe(`https://github.com/lkleen/malva/blob/${COMMIT}/LICENSE`);
  });

  it('leads to the repository when the commit is unknown', () => {
    expect(sourceUrl(null)).toBe('https://github.com/lkleen/malva');
    expect(licenseUrl(null)).toBe('https://github.com/lkleen/malva/blob/main/LICENSE');
  });
});
