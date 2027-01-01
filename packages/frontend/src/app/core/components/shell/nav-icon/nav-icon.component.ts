import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type NavIconName =
  'overview' | 'banks' | 'accounts' | 'transactions' | 'categories' | 'settings';

/**
 * Navigation icon component. Renders inline SVG icons with currentColor stroke.
 * Always marked aria-hidden — the parent nav link provides the accessible name.
 */
@Component({
  selector: 'app-nav-icon',
  templateUrl: './nav-icon.component.html',
  styleUrl: './nav-icon.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NavIconComponent {
  readonly name = input.required<NavIconName>();
}
