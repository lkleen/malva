import type { About, BuildInfo } from '@malva/shared/contracts/about';
import type { Locale } from '../../core/models/locale.model';
import type { ReleaseNote } from './release-notes';

export const REPOSITORY_URL: string = 'https://github.com/lkleen/malva';

/** How many digits of the commit hash the version text shows. */
const SHORT_HASH_LENGTH: number = 7;

/** The version text in two parts, so that a narrow line can break before the `+…` suffix. */
export interface VersionLabel {
  readonly main: string;
  readonly suffix: '' | '+uncommitted' | '+unknown';
}

export function versionLabel(about: About): VersionLabel {
  const build: BuildInfo | null = about.build;
  if (build === null) return { main: about.version, suffix: '+unknown' };
  if (build.state === 'release') return { main: about.version, suffix: '' };
  return {
    main: `${about.version}.${build.commit.slice(0, SHORT_HASH_LENGTH)}`,
    suffix: build.state === 'uncommitted' ? '+uncommitted' : '',
  };
}

/** The line below the version. A release without a notes entry has no date, hence no line. */
export type BuildDescription =
  | { readonly key: 'about.build.released'; readonly date: string }
  | { readonly key: 'about.build.commit' | 'about.build.uncommitted' };

export function buildDescription(
  about: About,
  notes: readonly ReleaseNote[],
): BuildDescription | null {
  switch (about.build?.state) {
    // An unknown commit is never presented as a release.
    case undefined:
    case 'commit':
      return { key: 'about.build.commit' };
    case 'uncommitted':
      return { key: 'about.build.uncommitted' };
    case 'release': {
      const entry: ReleaseNote | undefined = notes.find(
        (note: ReleaseNote): boolean => note.version === about.version,
      );
      return entry ? { key: 'about.build.released', date: entry.date } : null;
    }
  }
}

/** An ISO date (`yyyy-mm-dd`) written out in the user's language. */
export function formatReleaseDate(date: string, locale: Locale): string {
  const tags: Record<Locale, string> = { en: 'en-US', de: 'de-DE' };
  // UTC on both sides: a date without a time must not move to the day before.
  return new Intl.DateTimeFormat(tags[locale], { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

/** The source code of the running commit; the repository when the commit is unknown. */
export function sourceUrl(build: BuildInfo | null): string {
  return build === null ? REPOSITORY_URL : `${REPOSITORY_URL}/tree/${build.commit}`;
}

export function licenseUrl(build: BuildInfo | null): string {
  return `${REPOSITORY_URL}/blob/${build === null ? 'main' : build.commit}/LICENSE`;
}
