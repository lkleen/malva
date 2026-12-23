import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { TranslationService } from '../../../core/services/translation.service';

/**
 * The trace id of a failed request, as a line of its own under the error text; put it inside the
 * message's element, so it is announced with it. Renders nothing without an id.
 */
@Component({
  selector: 'app-trace-id',
  templateUrl: './trace-id.component.html',
  styleUrl: './trace-id.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TraceIdComponent {
  protected readonly i18n: TranslationService = inject(TranslationService);

  readonly traceId = input.required<string | null>();
}
