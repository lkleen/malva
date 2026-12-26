import { Component } from '@angular/core';
import type { DockingLayout } from '../docking-layout';

@Component({ selector: 'app-main-stub', template: 'main content' })
export class MainStubComponent {}

@Component({ selector: 'app-side-stub', template: 'side content' })
export class SideStubComponent {}

/** Two stacked panels on the left, one on the right and two tabs at the bottom. */
export const LAYOUT: DockingLayout = {
  storageKey: 'transactions',
  main: { id: 'table', titleKey: 'nav.transactions', component: MainStubComponent },
  panels: [
    {
      id: 'accounts',
      titleKey: 'nav.accounts',
      component: SideStubComponent,
      side: 'left',
      size: 260,
      share: 1,
    },
    {
      id: 'categories',
      titleKey: 'nav.categories',
      component: SideStubComponent,
      side: 'left',
      size: 260,
      share: 3,
    },
    {
      id: 'details',
      titleKey: 'nav.settings',
      component: SideStubComponent,
      side: 'right',
      size: 300,
    },
    {
      id: 'history',
      titleKey: 'nav.overview',
      component: SideStubComponent,
      side: 'bottom',
      size: 200,
    },
    {
      id: 'list',
      titleKey: 'transactions.title',
      component: SideStubComponent,
      side: 'bottom',
      size: 200,
      tabWith: 'history',
    },
  ],
};
