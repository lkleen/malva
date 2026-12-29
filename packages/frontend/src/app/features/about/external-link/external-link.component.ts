import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { TranslationService } from '../../../core/services/translation.service';

/** A link that leaves Malva: opens in a new tab, and says so with an icon and to screen readers. */
@Component({
  selector: 'app-external-link',
  templateUrl: './external-link.component.html',
  styleUrl: './external-link.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExternalLinkComponent {
  protected readonly i18n: TranslationService = inject(TranslationService);

  readonly href = input.required<string>();
  readonly text = input.required<string>();
}
