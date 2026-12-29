import { InjectionToken } from '@angular/core';
import de from '../../../release-notes/de.json';
import en from '../../../release-notes/en.json';
import type { Locale } from '../../core/models/locale.model';

/** One release in `src/release-notes/<locale>.json`. */
export interface ReleaseNote {
  /** `x.y.z`. */
  readonly version: string;
  /** ISO date, `yyyy-mm-dd`. */
  readonly date: string;
  readonly highlights: readonly string[];
}

export type ReleaseNotes = Record<Locale, readonly ReleaseNote[]>;

/** The bundled release notes, newest first; a token so that specs can put their own in place. */
export const RELEASE_NOTES: InjectionToken<ReleaseNotes> = new InjectionToken<ReleaseNotes>(
  'RELEASE_NOTES',
  { providedIn: 'root', factory: (): ReleaseNotes => ({ en, de }) },
);
