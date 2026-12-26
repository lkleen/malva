import { Injectable, inject } from '@angular/core';
import type { CategoryEditableFields, CategoryRow } from '@malva/shared/contracts/categories';
import { FinanceStore } from '../../../core/finance/finance.store';
import { TaxDataService } from '../../../core/services/tax-data.service';
import { TaxSectionsService } from '../../../core/services/tax-sections.service';
import { TaxTagsService } from '../../../core/services/tax-tags.service';
import { TranslationService } from '../../../core/services/translation.service';
import { CategoryFormState, type CategoryFormServices } from './category-form-state';

/** Makes the state of a category form, for the panel and for the "New category" dialog. */
@Injectable({ providedIn: 'root' })
export class CategoryForms {
  private readonly services: CategoryFormServices = {
    source: inject(FinanceStore),
    taxTags: inject(TaxTagsService),
    taxSections: inject(TaxSectionsService),
    taxData: inject(TaxDataService),
    i18n: inject(TranslationService),
  };

  /** A new category, prefilled with `initial`. */
  create(initial: CategoryEditableFields): CategoryFormState {
    return new CategoryFormState({ mode: 'create', initial }, this.services);
  }

  edit(category: CategoryRow): CategoryFormState {
    return new CategoryFormState({ mode: 'edit', category }, this.services);
  }
}
