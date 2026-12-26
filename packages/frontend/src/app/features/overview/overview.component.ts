import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FinanceStore } from '../../core/finance/finance.store';
import { PeriodPickerComponent } from '../../shared/components/period-picker/period-picker.component';
import { ViewToolbarComponent } from '../../shared/components/view-toolbar/view-toolbar.component';
import { DockingHostComponent } from '../../shared/docking/docking-host/docking-host.component';
import { provideDocking } from '../../shared/docking/docking.controller';
import { PanelsMenuComponent } from '../../shared/docking/panels-menu/panels-menu.component';
import { PANEL_SCOPE, type PanelScope } from '../panels/panel-scope';
import { OVERVIEW_LAYOUT } from './overview.layout';

/** The overview is always about all accounts, whatever is filtered in the transactions view. */
const EVERYTHING: PanelScope = {
  excludedAccountIds: signal<ReadonlySet<number>>(new Set<number>()),
  category: signal<number | 'none' | null>(null),
  label: signal<string | null>(null),
};

/** The landing page: the figures of the period, with accounts, transactions and history around. */
@Component({
  selector: 'app-overview',
  templateUrl: './overview.component.html',
  styleUrl: './overview.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [provideDocking(OVERVIEW_LAYOUT), { provide: PANEL_SCOPE, useValue: EVERYTHING }],
  imports: [DockingHostComponent, PanelsMenuComponent, PeriodPickerComponent, ViewToolbarComponent],
})
export class OverviewComponent {
  constructor() {
    inject(FinanceStore).refresh();
  }
}
