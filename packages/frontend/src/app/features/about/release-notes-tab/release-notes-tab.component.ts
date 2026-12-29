import { ChangeDetectionStrategy, Component, computed, inject, type Signal } from '@angular/core';
import type { TranslationKey } from '../../../core/models/translation.model';
import { LocaleService } from '../../../core/services/locale.service';
import { TranslationService } from '../../../core/services/translation.service';
import { AboutStore } from '../about.store';
import {
  RELEASE_NOTES,
  type ReleaseCategory,
  type ReleaseNote,
  type ReleaseNotes,
} from '../release-notes';
import { formatReleaseDate } from '../version-label';

interface ReleaseView extends ReleaseNote {
  readonly dateText: string;
  readonly running: boolean;
}

/** About tab: what each release brought, newest first. */
@Component({
  selector: 'app-release-notes-tab',
  templateUrl: './release-notes-tab.component.html',
  styleUrl: './release-notes-tab.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReleaseNotesTabComponent {
  protected readonly i18n: TranslationService = inject(TranslationService);
  private readonly locale = inject(LocaleService).locale;
  private readonly notes: ReleaseNotes = inject(RELEASE_NOTES);
  private readonly releasedVersion: Signal<string | null> = inject(AboutStore).releasedVersion;

  protected readonly categoryKeys: Readonly<Record<ReleaseCategory, TranslationKey>> = {
    features: 'about.releaseNotes.features',
    changes: 'about.releaseNotes.changes',
    bugfixes: 'about.releaseNotes.bugfixes',
  };

  protected readonly releases: Signal<readonly ReleaseView[]> = computed<readonly ReleaseView[]>(
    () =>
      this.notes[this.locale()].map((note: ReleaseNote): ReleaseView => ({
        ...note,
        dateText: formatReleaseDate(note.date, this.locale()),
        running: note.version === this.releasedVersion(),
      })),
  );
}
