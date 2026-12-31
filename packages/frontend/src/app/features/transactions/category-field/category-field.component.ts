import { CdkTrapFocus } from '@angular/cdk/a11y';
import { type ConnectedPosition, OverlayModule } from '@angular/cdk/overlay';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import { FinanceStore } from '../../../core/finance/finance.store';
import type { TranslationKey } from '../../../core/models/translation.model';
import { TranslationService } from '../../../core/services/translation.service';
import { CategorySwatchComponent } from '../../../shared/components/category-swatch/category-swatch.component';
import { CategoryPickerComponent } from '../category-picker/category-picker.component';

let nextId = 0;

/**
 * A form field that shows a category's path and opens the searchable category tree to choose
 * another one, or none.
 */
@Component({
  selector: 'app-category-field',
  templateUrl: './category-field.component.html',
  styleUrl: './category-field.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CategoryPickerComponent, CategorySwatchComponent, CdkTrapFocus, OverlayModule],
})
export class CategoryFieldComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly finance = inject(FinanceStore);

  readonly label = input.required<string>();
  /** `null` = no category, `undefined` = nothing chosen (or different values) yet. */
  readonly value = input.required<number | null | undefined>();
  /** Shown while `value` is `undefined`. */
  readonly placeholder = input<string>('');
  readonly disabled = input<boolean>(false);
  /** Only shows the value, undimmed. */
  readonly readOnly = input<boolean>(false);
  /** The categories to choose from; all unless given. */
  readonly categories = input<readonly CategoryRow[] | null>(null);
  /** What `null` is called. */
  readonly noneKey = input<TranslationKey>('transactions.edit.noCategory');
  /** The button that picks `null`; like {@link noneKey} unless given. */
  readonly clearKey = input<TranslationKey | null>(null);
  /** The category shown while `value` is `null`: the one that then applies by itself. */
  readonly automaticId = input<number | null>(null);
  readonly picked = output<number | null>();

  protected readonly id: string = `category-field-${nextId++}`;
  protected readonly isOpen = signal<boolean>(false);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');

  /** The category to show: the chosen one, else the one that applies by itself. */
  protected readonly shownId = computed<number | null>(() => {
    const value: number | null | undefined = this.value();
    return value === null ? this.automaticId() : (value ?? null);
  });

  protected readonly text = computed<string>(() => {
    if (this.value() === undefined) return this.placeholder();
    const id: number | null = this.shownId();
    if (id === null) return this.i18n.t(this.noneKey());
    return this.finance.categoryPathsById().get(id) ?? String(id);
  });

  protected readonly color = computed<string | null>(() => {
    const id: number | null = this.shownId();
    return id === null ? null : (this.finance.categoryColorsById().get(id) ?? null);
  });

  protected readonly positions: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
  ];

  focus(): void {
    this.trigger().nativeElement.focus();
  }

  /** Focus goes back to the field through `cdkTrapFocusAutoCapture`. */
  protected close(): void {
    this.isOpen.set(false);
  }

  protected pick(id: number | null): void {
    this.close();
    this.picked.emit(id);
  }
}
