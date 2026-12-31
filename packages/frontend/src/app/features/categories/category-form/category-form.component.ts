import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  viewChild,
} from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import { FinanceStore } from '../../../core/finance/finance.store';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import { TaxDescriptionComponent } from '../../../core/tax/tax-description/tax-description.component';
import { TAX_EXCLUDED_CODE } from '../../../core/tax/tax-sections';
import { accountLabel } from '../../../core/utils/account-label';
import { CategoryFieldComponent } from '../../transactions/category-field/category-field.component';
import {
  TAX_INHERIT,
  taxSectionLabel,
  type CategoryFormState,
  type TypeChoice,
} from './category-form-state';

/** The name's field, for whoever opens the form. */
export const CATEGORY_NAME_ID = 'category-edit-name';

/** The fields of a category, read-only for a viewer. Saving is up to whoever shows them. */
@Component({
  selector: 'app-category-form',
  templateUrl: './category-form.component.html',
  styleUrl: './category-form.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CategoryFieldComponent, TaxDescriptionComponent],
})
export class CategoryFormComponent {
  protected readonly i18n = inject(TranslationService);
  private readonly finance = inject(FinanceStore);
  protected readonly canEdit = inject(MeService).canEdit;
  private readonly nameField = viewChild.required<ElementRef<HTMLInputElement>>('nameField');
  private readonly colorField = viewChild.required<ElementRef<HTMLInputElement>>('colorField');

  readonly state = input.required<CategoryFormState>();

  protected readonly nameId: string = CATEGORY_NAME_ID;
  protected readonly colorId: string = 'category-edit-color';
  protected readonly colorHintId: string = 'category-edit-color-hint';
  /** `<input type="color">` needs a value; shown while no colour applies. */
  protected readonly fallbackColor: string = '#808080';
  protected readonly patternErrorId: string = 'category-edit-pattern-error';
  protected readonly taxId: string = 'category-edit-tax';
  protected readonly taxDescriptionId: string = 'category-edit-tax-description';
  protected readonly taxInherit: string = TAX_INHERIT;
  protected readonly taxExcluded: string = TAX_EXCLUDED_CODE;
  protected readonly typeChoices: readonly TypeChoice[] = ['any', 'expense', 'income'];
  protected readonly accounts = computed<readonly AccountRow[]>(() => this.finance.accounts());
  protected readonly accountName: typeof accountLabel = accountLabel;
  protected readonly sectionLabel: typeof taxSectionLabel = taxSectionLabel;

  focusName(): void {
    this.nameField().nativeElement.focus();
  }

  protected onTaxChange(event: Event): void {
    this.state().pickTax(this.valueOf(event));
  }

  protected typeLabelKey(
    choice: TypeChoice,
  ): 'categories.type.any' | 'categories.type.expense' | 'categories.type.income' {
    return `categories.type.${choice}`;
  }

  protected valueOf(event: Event): string {
    const target: EventTarget | null = event.target;
    if (!(
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    )) {
      throw new Error('expected a form control event');
    }
    return target.value;
  }

  protected checkedOf(event: Event): boolean {
    const target: EventTarget | null = event.target;
    if (!(target instanceof HTMLInputElement)) throw new Error('expected a checkbox event');
    return target.checked;
  }

  protected onAccountChange(event: Event): void {
    const value: string = this.valueOf(event);
    this.state().accountId.set(value === '' ? null : Number(value));
  }

  protected onTypeChange(event: Event): void {
    const value: string = this.valueOf(event);
    if (value !== 'any' && value !== 'expense' && value !== 'income') {
      throw new Error(`unknown type choice "${value}"`);
    }
    this.state().typeChoice.set(value);
  }

  /** The button goes away with the colour, so the focus moves to the field. */
  protected removeColor(): void {
    this.state().color.set(null);
    this.colorField().nativeElement.focus();
  }
}
