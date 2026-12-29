import { InjectionToken } from '@angular/core';
import de from '../../../release-notes/de.json';
import en from '../../../release-notes/en.json';
import type { Locale } from '../../core/models/locale.model';

export type ReleaseCategory = 'features' | 'changes' | 'bugfixes';

export interface ReleaseSection {
  readonly category: ReleaseCategory;
  readonly items: readonly string[];
}

/** One release in `src/release-notes/<locale>.json`. */
export interface ReleaseNote {
  /** `x.y.z`. */
  readonly version: string;
  /** ISO date, `yyyy-mm-dd`. */
  readonly date: string;
  /** In the order features, changes, bugfixes; a category without items is left out. */
  readonly sections: readonly ReleaseSection[];
}

export type ReleaseNotes = Record<Locale, readonly ReleaseNote[]>;

/** The bundled release notes, newest first; a token so that specs can put their own in place. */
export const RELEASE_NOTES: InjectionToken<ReleaseNotes> = new InjectionToken<ReleaseNotes>(
  'RELEASE_NOTES',
  {
    providedIn: 'root',
    factory: (): ReleaseNotes => ({
      // JSON types a category as `string`; release-notes.spec.ts checks the values.
      en: en as readonly ReleaseNote[],
      de: de as readonly ReleaseNote[],
    }),
  },
);
