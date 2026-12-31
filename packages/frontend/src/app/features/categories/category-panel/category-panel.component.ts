import {
  ChangeDetectionStrategy,
  Component,
  afterRenderEffect,
  inject,
  viewChild,
} from '@angular/core';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import { CategoryFormComponent } from '../category-form/category-form.component';
import { CategoryProblemComponent } from '../category-form/category-problem.component';
import { CategoryEditor } from './category-editor';

/** Edits the category chosen in the table; a viewer only sees it. */
@Component({
  selector: 'app-category-panel',
  templateUrl: './category-panel.component.html',
  styleUrl: './category-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CategoryFormComponent, CategoryProblemComponent],
})
export class CategoryPanelComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly editor = inject(CategoryEditor);
  protected readonly canEdit = inject(MeService).canEdit;
  private readonly form = viewChild(CategoryFormComponent);

  constructor() {
    afterRenderEffect((): void => {
      const form: CategoryFormComponent | undefined = this.form();
      if (!this.editor.focusRequest() || form === undefined) return;
      this.editor.focusRequest.set(false);
      // After the menu the command came from has given the focus back.
      setTimeout((): void => form.focusName());
    });
  }
}
