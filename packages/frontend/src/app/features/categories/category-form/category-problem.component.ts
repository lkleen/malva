import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { TranslationKey } from '../../../core/models/translation.model';
import { TaxDataService } from '../../../core/services/tax-data.service';
import { TranslationService } from '../../../core/services/translation.service';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import type { CategoryFormState } from './category-form-state';
import type { CategorySaveError } from './category-form.model';

const ERROR_KEYS: Readonly<Record<CategorySaveError, TranslationKey>> = {
  conflict: 'categories.edit.conflict',
  cycle: 'categories.edit.cycle',
  generic: 'categories.edit.error',
};

/** Why a category form cannot be saved, or was not. Empty while there is no problem. */
@Component({
  selector: 'app-category-problem',
  templateUrl: './category-problem.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TraceIdComponent],
})
export class CategoryProblemComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly taxData = inject(TaxDataService);

  readonly state = input.required<CategoryFormState>();

  protected readonly problem = computed<{
    readonly key: TranslationKey;
    readonly traceId: string | null;
    readonly retry: boolean;
  } | null>(() => {
    const tax = this.state().taxError();
    if (tax !== null) return { key: 'categories.edit.taxError', traceId: tax.traceId, retry: true };
    const error = this.state().error();
    if (error === null) return null;
    return { key: ERROR_KEYS[error.kind], traceId: error.traceId, retry: false };
  });
}
