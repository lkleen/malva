import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * A category's colour: a swatch plus the stored `#rrggbb` value; a category without a colour
 * shows a dash and no swatch.
 */
@Component({
  selector: 'app-category-color-cell',
  templateUrl: './color-cell.component.html',
  styleUrl: './color-cell.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ColorCellComponent {
  /** The CSS colour, `null` when the category has none of its own. */
  readonly cssColor = input.required<string | null>();

  /** The colour exactly as stored (`#rrggbb`). */
  readonly stored = input.required<string | null>();
}
