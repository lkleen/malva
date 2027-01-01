import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslationService } from '../../../core/services/translation.service';
import { ConnectionEditor } from './connection-editor';
import { ConnectionFormComponent } from './connection-form.component';

/** The settings of the chosen bank connection. */
@Component({
  selector: 'app-connection-panel',
  templateUrl: './connection-panel.component.html',
  styleUrl: './connection-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConnectionFormComponent],
})
export class ConnectionPanelComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly editor = inject(ConnectionEditor);
}
