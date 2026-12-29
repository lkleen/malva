import type { ReleaseNote, ReleaseNotes } from '../app/features/about/release-notes';
import de from './de.json';
import en from './en.json';

const VERSION_PATTERN: RegExp = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function versionParts(version: string): number[] {
  if (!VERSION_PATTERN.test(version)) throw new Error(`Not a x.y.z version: ${version}`);
  return version.split('.').map(Number);
}

/** Positive when `a` is the later version. */
function compareVersions(a: string, b: string): number {
  const left: number[] = versionParts(a);
  const right: number[] = versionParts(b);
  const index: number = left.findIndex((part: number, i: number): boolean => part !== right[i]);
  return index === -1 ? 0 : left[index] - right[index];
}

function isIsoDate(date: string): boolean {
  const parsed: Date = new Date(`${date}T00:00:00Z`);
  // The round trip rejects other formats and days that do not exist, such as February 30.
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

/** What is wrong with one language's file; empty when nothing is. */
function fileProblems(notes: readonly ReleaseNote[]): string[] {
  return notes.flatMap((note: ReleaseNote, i: number): string[] => {
    const problems: string[] = [];
    if (!VERSION_PATTERN.test(note.version)) problems.push(`version ${note.version}`);
    else {
      const previous: ReleaseNote | undefined = notes[i - 1];
      if (
        previous &&
        VERSION_PATTERN.test(previous.version) &&
        compareVersions(previous.version, note.version) <= 0
      ) {
        problems.push(`order ${previous.version} before ${note.version}`);
      }
    }
    if (!isIsoDate(note.date)) problems.push(`date ${note.date}`);
    if (note.highlights.length === 0) problems.push(`no highlights in ${note.version}`);
    if (note.highlights.some((highlight: string): boolean => highlight.trim() === '')) {
      problems.push(`empty highlight in ${note.version}`);
    }
    return problems;
  });
}

/** What the translations must have in common, one line per release. */
function outline(notes: readonly ReleaseNote[]): string[] {
  return notes.map(
    (note: ReleaseNote): string => `${note.version} ${note.date} ${note.highlights.length}`,
  );
}

describe('release note files', () => {
  const files: ReleaseNotes = { en, de };

  it.each(['en', 'de'] as const)('%s.json is well formed', (locale: 'en' | 'de') => {
    expect(fileProblems(files[locale])).toEqual([]);
  });

  it('has the same versions, dates and highlight counts in both languages', () => {
    expect(outline(files.de)).toEqual(outline(files.en));
  });
});

// The real files are empty until the first release, so the checks are proven on samples.
describe('release note checks', () => {
  const sample: readonly ReleaseNote[] = [
    { version: '0.10.0', date: '2027-02-14', highlights: ['Two'] },
    { version: '0.9.1', date: '2026-12-28', highlights: ['One'] },
  ];

  it('accept a well formed list', () => {
    expect(fileProblems(sample)).toEqual([]);
  });

  it.each<[string, readonly ReleaseNote[], string]>([
    ['ascending versions', [sample[1], sample[0]], 'order 0.9.1 before 0.10.0'],
    ['a repeated version', [sample[0], sample[0]], 'order 0.10.0 before 0.10.0'],
    ['a short version', [{ ...sample[0], version: '0.1' }], 'version 0.1'],
    ['a day that does not exist', [{ ...sample[0], date: '2027-02-30' }], 'date 2027-02-30'],
    ['another date format', [{ ...sample[0], date: '14.02.2027' }], 'date 14.02.2027'],
    ['no highlights', [{ ...sample[0], highlights: [] }], 'no highlights in 0.10.0'],
    ['a blank highlight', [{ ...sample[0], highlights: [' '] }], 'empty highlight in 0.10.0'],
  ])('reject %s', (_case: string, notes: readonly ReleaseNote[], problem: string) => {
    expect(fileProblems(notes)).toEqual([problem]);
  });

  it('tell translations apart by their highlight count', () => {
    expect(outline([{ ...sample[0], highlights: ['Zwei', 'Drei'] }])).not.toEqual(
      outline([sample[0]]),
    );
  });
});
