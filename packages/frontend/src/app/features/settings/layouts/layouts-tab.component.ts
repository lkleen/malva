import { LiveAnnouncer } from '@angular/cdk/a11y';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslationService } from '../../../core/services/translation.service';
import {
  DOCKED_VIEWS,
  type DockedView,
  type DockedViewKey,
} from '../../../shared/docking/docked-views';
import { LayoutPersistenceService } from '../../../shared/docking/layout-persistence.service';

/** Settings tab: which views have an own arrangement in this browser, and back to the default. */
@Component({
  selector: 'app-layouts-tab',
  templateUrl: './layouts-tab.component.html',
  styleUrl: './layouts-tab.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Another tab or window of Malva saved or reset a layout.
  host: { '(window:storage)': 'readCustomized()' },
})
export class LayoutsTabComponent {
  private readonly persistence = inject(LayoutPersistenceService);
  private readonly announcer = inject(LiveAnnouncer);
  protected readonly i18n = inject(TranslationService);

  protected readonly views: readonly DockedView[] = DOCKED_VIEWS;
  protected readonly customized = signal<ReadonlySet<DockedViewKey>>(this.savedKeys());

  protected readCustomized(): void {
    this.customized.set(this.savedKeys());
  }

  protected reset(view: DockedView): void {
    // The button stays focusable while it has nothing to do, so a click can still arrive.
    if (!this.customized().has(view.storageKey)) return;
    this.persistence.reset(view);
    this.readCustomized();
    void this.announcer.announce(
      this.i18n.t('settings.layouts.done', { view: this.i18n.t(view.titleKey) }),
    );
  }

  private savedKeys(): ReadonlySet<DockedViewKey> {
    return new Set(
      DOCKED_VIEWS.filter((view: DockedView): boolean => this.persistence.isSaved(view)).map(
        (view: DockedView): DockedViewKey => view.storageKey,
      ),
    );
  }
}
