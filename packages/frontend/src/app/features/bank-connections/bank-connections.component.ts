import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  viewChild,
} from '@angular/core';
import { FinanceStore } from '../../core/finance/finance.store';
import { MeService } from '../../core/services/me.service';
import { TranslationService } from '../../core/services/translation.service';
import { ViewToolbarComponent } from '../../shared/components/view-toolbar/view-toolbar.component';
import { DockingHostComponent } from '../../shared/docking/docking-host/docking-host.component';
import { provideDocking } from '../../shared/docking/docking.controller';
import { PanelsMenuComponent } from '../../shared/docking/panels-menu/panels-menu.component';
import { ConnectionEditor } from '../panels/connection-panel/connection-editor';
import { BANK_CONNECTIONS_LAYOUT } from './bank-connections.layout';
import { BankConnectionsService } from './bank-connections.service';
import { BankConnectionsView } from './bank-connections.view';

/**
 * The bank connections view: the list, in whose place a connection is added, with the chosen
 * connection's settings docked beside it and its sync below.
 */
@Component({
  selector: 'app-bank-connections',
  templateUrl: './bank-connections.component.html',
  styleUrl: './bank-connections.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [provideDocking(BANK_CONNECTIONS_LAYOUT), ConnectionEditor, BankConnectionsView],
  imports: [DockingHostComponent, PanelsMenuComponent, ViewToolbarComponent],
})
export class BankConnectionsComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly view = inject(BankConnectionsView);
  private readonly me = inject(MeService);
  private readonly addButton = viewChild<ElementRef<HTMLButtonElement>>('add');

  /** Demo mode has no bank connections, so nothing to add. */
  protected readonly canAdd = computed<boolean>(
    () => this.me.isOwner() && !this.me.isDemo() && !this.view.adding(),
  );

  constructor() {
    inject(FinanceStore).refresh();
    inject(BankConnectionsService).reload();
    afterRenderEffect((): void => {
      const button: ElementRef<HTMLButtonElement> | undefined = this.addButton();
      if (!this.view.focusAdd() || button === undefined) return;
      this.view.focusAdd.set(false);
      button.nativeElement.focus();
    });
  }
}
