import { CdkPortalOutlet } from '@angular/cdk/portal';
import { ChangeDetectionStrategy, Component, effect, inject, viewChild } from '@angular/core';
import { FinanceStore } from '../../core/finance/finance.store';
import { TaxDataService } from '../../core/services/tax-data.service';
import { TranslationService } from '../../core/services/translation.service';
import { DensityPickerComponent } from '../../shared/components/density-picker/density-picker.component';
import { PeriodPickerComponent } from '../../shared/components/period-picker/period-picker.component';
import { ViewToolbarComponent } from '../../shared/components/view-toolbar/view-toolbar.component';
import { DockingHostComponent } from '../../shared/docking/docking-host/docking-host.component';
import { provideDocking } from '../../shared/docking/docking.controller';
import { PanelsMenuComponent } from '../../shared/docking/panels-menu/panels-menu.component';
import { PANEL_SCOPE } from '../panels/panel-scope';
import { CATEGORIES_LAYOUT } from './categories.layout';
import { CategoriesStore } from './categories.store';
import { CategoryEditor } from './category-panel/category-editor';
import { categoryScope } from './category-scope';
import { TaxSectionEditor } from './tax-sections-panel/tax-section-editor';

/**
 * The categories view: the category tree, with the chosen category's form, its transactions and the tax
 * sections docked around it.
 */
@Component({
  selector: 'app-categories',
  templateUrl: './categories.component.html',
  styleUrl: './categories.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    provideDocking(CATEGORIES_LAYOUT),
    { provide: PANEL_SCOPE, useFactory: categoryScope },
    CategoriesStore,
    CategoryEditor,
    TaxSectionEditor,
  ],
  imports: [
    CdkPortalOutlet,
    DensityPickerComponent,
    DockingHostComponent,
    PanelsMenuComponent,
    PeriodPickerComponent,
    ViewToolbarComponent,
  ],
})
export class CategoriesComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly store = inject(CategoriesStore);
  private readonly toolbarOutlet = viewChild(CdkPortalOutlet);

  constructor() {
    effect((): void => this.store.toolbar.outlet.set(this.toolbarOutlet()));
    inject(FinanceStore).refresh();
    inject(TaxDataService).ensureLoaded();
  }

  protected onSearchInput(event: Event): void {
    this.store.search.set((event.target as HTMLInputElement).value);
  }
}
