import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslationService } from '../../../core/services/translation.service';
import { BankConnectionsView } from '../../bank-connections/bank-connections.view';
import { ConnectionEditor } from '../connection-panel/connection-editor';
import { SyncProgressComponent } from './sync-progress.component';

/** The sync of the chosen bank connection. */
@Component({
  selector: 'app-sync-panel',
  templateUrl: './sync-panel.component.html',
  styleUrl: './sync-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SyncProgressComponent],
})
export class SyncPanelComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly editor = inject(ConnectionEditor);
  protected readonly view = inject(BankConnectionsView);
}
