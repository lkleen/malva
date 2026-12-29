import { ChangeDetectionStrategy, Component, computed, inject, type Signal } from '@angular/core';
import type { BuildInfo } from '@malva/shared/contracts/about';
import type { TranslationKey } from '../../../core/models/translation.model';
import { LocaleService } from '../../../core/services/locale.service';
import { TranslationService } from '../../../core/services/translation.service';
import { LogoComponent } from '../../../shared/components/logo/logo.component';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { AboutStore, type AboutState } from '../about.store';
import { ExternalLinkComponent } from '../external-link/external-link.component';
import { RELEASE_NOTES, type ReleaseNotes } from '../release-notes';
import {
  buildDescription,
  formatReleaseDate,
  licenseUrl,
  sourceUrl,
  versionLabel,
  type BuildDescription,
  type VersionLabel,
} from '../version-label';

interface VersionView {
  readonly label: VersionLabel;
  /** The line below the version, translated; `null` when there is nothing to say. */
  readonly description: string | null;
}

/** The running version with its source code and license, or why it is not known. */
@Component({
  selector: 'app-about-version',
  templateUrl: './about-version.component.html',
  styleUrl: './about-version.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ExternalLinkComponent, LogoComponent, TraceIdComponent],
})
export class AboutVersionComponent {
  protected readonly i18n: TranslationService = inject(TranslationService);
  private readonly locale = inject(LocaleService).locale;
  private readonly notes: ReleaseNotes = inject(RELEASE_NOTES);
  protected readonly state: Signal<AboutState> = inject(AboutStore).state;

  protected readonly version: Signal<VersionView | null> = computed<VersionView | null>(() => {
    const state: AboutState = this.state();
    if (state.status !== 'loaded') return null;
    const description: BuildDescription | null = buildDescription(
      state.about,
      this.notes[this.locale()],
    );
    return {
      label: versionLabel(state.about),
      description: description === null ? null : this.describe(description),
    };
  });

  /** `null` until the commit is known: the links then lead to the repository itself. */
  private readonly build: Signal<BuildInfo | null> = computed<BuildInfo | null>(() => {
    const state: AboutState = this.state();
    return state.status === 'loaded' ? state.about.build : null;
  });

  protected readonly sourceUrl: Signal<string> = computed<string>(() => sourceUrl(this.build()));
  protected readonly licenseUrl: Signal<string> = computed<string>(() => licenseUrl(this.build()));

  protected errorKey(status: number): TranslationKey {
    if (status === 0) return 'about.loadError.unreachable';
    if (status === 403) return 'about.loadError.forbidden';
    return 'about.loadError.server';
  }

  private describe(description: BuildDescription): string {
    if (description.key !== 'about.build.released') return this.i18n.t(description.key);
    return this.i18n.t(description.key, {
      date: formatReleaseDate(description.date, this.locale()),
    });
  }
}
