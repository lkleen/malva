import { Routes } from '@angular/router';
import { draftGuard } from '../../core/drafts/draft-guard';
import { CategoriesComponent } from './categories.component';

/** Mounted at `/:locale/categories`. */
export const CATEGORIES_ROUTES: Routes = [
  { path: '', pathMatch: 'full', component: CategoriesComponent, canDeactivate: [draftGuard] },
];
