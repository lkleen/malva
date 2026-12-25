import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import type { TranslationKey } from '../../../core/models/translation.model';
import { TranslationService } from '../../../core/services/translation.service';

/**
 * The one row at the top of every view: its title, then the projected controls. Controls marked
 * `viewToolbarEnd` go to the trailing end. The row wraps when it gets narrow; the look of the
 * controls comes from the global `.toolbar-control` styles.
 */
@Component({
  selector: 'app-view-toolbar',
  template: `
    <header class="view-toolbar">
      <h1 class="view-toolbar__title">{{ i18n.t(titleKey()) }}</h1>
      <ng-content />
      <div class="view-toolbar__end"><ng-content select="[viewToolbarEnd]" /></div>
    </header>
  `,
  styleUrl: './view-toolbar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ViewToolbarComponent {
  protected readonly i18n = inject(TranslationService);
  readonly titleKey = input.required<TranslationKey>();
}
