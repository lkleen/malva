import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Malva logo — five-petal mallow mark as inline SVG plus optional wordmark. The mark is decorative
 * (aria-hidden) — the parent supplies the accessible name.
 */
@Component({
  selector: 'app-logo',
  templateUrl: './logo.component.html',
  styleUrl: './logo.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LogoComponent {
  readonly size = input<'sm' | 'md'>('md');
  readonly wordmark = input<boolean>(true);
}
