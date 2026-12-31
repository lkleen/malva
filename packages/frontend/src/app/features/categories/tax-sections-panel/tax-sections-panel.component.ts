import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  inject,
  viewChild,
} from '@angular/core';
import type { TranslationKey } from '../../../core/models/translation.model';
import { MeService } from '../../../core/services/me.service';
import { TaxDataService } from '../../../core/services/tax-data.service';
import { TranslationService } from '../../../core/services/translation.service';
import { TaxCodeComponent } from '../../../core/tax/tax-code/tax-code.component';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { TaxSectionEditor } from './tax-section-editor';
import {
  GUIDANCE_FIELDS,
  TAX_SECTION_CODE_MAX_LENGTH,
  type TaxSectionDraftField,
} from './tax-section.model';

const FIELD_LABEL_KEYS: Readonly<Record<TaxSectionDraftField, TranslationKey>> = {
  code: 'categories.taxSections.code',
  name: 'categories.taxSections.name',
  form: 'categories.taxSections.form',
  belongs: 'categories.taxSections.belongs',
  excludes: 'categories.taxSections.excludes',
  receipts: 'categories.taxSections.receipts',
  note: 'categories.taxSections.note',
};

/**
 * Maintains the tax sections: one row per section, which expands into an editor in place (read-only
 * for a viewer).
 */
@Component({
  selector: 'app-tax-sections-panel',
  templateUrl: './tax-sections-panel.component.html',
  styleUrl: './tax-sections-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TaxCodeComponent, TraceIdComponent],
})
export class TaxSectionsPanelComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly editor = inject(TaxSectionEditor);
  protected readonly taxData = inject(TaxDataService);
  protected readonly canEdit = inject(MeService).canEdit;
  private readonly codeInput = viewChild<ElementRef<HTMLInputElement>>('codeInput');

  protected readonly editorId: string = 'tax-section-editor';
  protected readonly codeId: string = 'tax-section-code';
  protected readonly codeErrorId: string = 'tax-section-code-error';
  protected readonly nameId: string = 'tax-section-name';
  protected readonly nameErrorId: string = 'tax-section-name-error';
  protected readonly formId: string = 'tax-section-form';
  protected readonly codeMaxLength: number = TAX_SECTION_CODE_MAX_LENGTH;
  protected readonly guidanceFields: readonly TaxSectionDraftField[] = GUIDANCE_FIELDS;

  constructor() {
    afterRenderEffect((): void => {
      const input: ElementRef<HTMLInputElement> | undefined = this.codeInput();
      if (!this.editor.focusRequest() || input === undefined) return;
      this.editor.focusRequest.set(false);
      input.nativeElement.focus();
    });
  }

  protected labelKey(field: TaxSectionDraftField): TranslationKey {
    return FIELD_LABEL_KEYS[field];
  }

  protected fieldId(field: TaxSectionDraftField): string {
    return `tax-section-${field}`;
  }

  protected onInput(field: TaxSectionDraftField, event: Event): void {
    this.editor.edit(field, (event.target as HTMLInputElement | HTMLTextAreaElement).value);
  }
}
