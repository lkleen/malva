import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** The colour in front of a category's name; neutral without one, so that the names stay aligned. */
@Component({
  selector: 'app-category-swatch',
  template: '',
  styleUrl: './category-swatch.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[style.background-color]': 'color()' },
})
export class CategorySwatchComponent {
  readonly color = input.required<string | null>();
}
