import { ChangeDetectionStrategy, Component, inject, linkedSignal } from '@angular/core';
import type { TranslationKey } from '../../../core/models/translation.model';
import { TranslationService } from '../../../core/services/translation.service';
import { RecentPanelComponent } from '../../panels/recent-panel/recent-panel.component';
import type { CategoryFormState } from '../category-form/category-form-state';
import { CategoryMatchesComponent } from '../category-matches/category-matches.component';
import { CategoryEditor } from '../category-panel/category-editor';

type Content = 'stored' | 'matches';

interface Choice {
  readonly content: Content;
  readonly labelKey: TranslationKey;
}

/**
 * The transactions of the chosen category, or those the pattern in its form matches. It turns to the
 * matches by itself as soon as the form is changed, because that is what the change is about.
 */
@Component({
  selector: 'app-category-transactions-panel',
  templateUrl: './category-transactions-panel.component.html',
  styleUrl: './category-transactions-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CategoryMatchesComponent, RecentPanelComponent],
})
export class CategoryTransactionsPanelComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly editor = inject(CategoryEditor);

  protected readonly choices: readonly Choice[] = [
    { content: 'stored', labelKey: 'categories.transactions.inCategory' },
    { content: 'matches', labelKey: 'categories.edit.previewTitle' },
  ];

  protected readonly content = linkedSignal<string, Content>({
    source: (): string => {
      const state: CategoryFormState | null = this.editor.state();
      return state === null ? '' : `${state.id}:${state.changed()}`;
    },
    computation: (key: string): Content => (key.endsWith(':true') ? 'matches' : 'stored'),
  });
}
