import type { DockingLayout } from '../../shared/docking/docking-layout';
import { CATEGORY_PANEL_ID } from './category-panel/category-editor';
import { CategoryPanelComponent } from './category-panel/category-panel.component';
import { CategoryTransactionsPanelComponent } from './category-transactions-panel/category-transactions-panel.component';
import { CategoriesTableComponent } from './table/categories-table.component';
import { TaxSectionsPanelComponent } from './tax-sections-panel/tax-sections-panel.component';

export const CATEGORIES_LAYOUT: DockingLayout = {
  storageKey: 'categories',
  main: { id: 'categories', titleKey: 'categories.title', component: CategoriesTableComponent },
  panels: [
    {
      id: CATEGORY_PANEL_ID,
      titleKey: 'categories.edit.titleEdit',
      component: CategoryPanelComponent,
      side: 'right',
      size: 400,
      share: 5,
    },
    {
      id: 'transactions',
      titleKey: 'transactions.title',
      component: CategoryTransactionsPanelComponent,
      side: 'right',
      size: 400,
      share: 4,
    },
    {
      id: 'tax-sections',
      titleKey: 'categories.taxSections.title',
      component: TaxSectionsPanelComponent,
      side: 'right',
      size: 400,
      share: 4,
      tabWith: 'transactions',
    },
  ],
};
