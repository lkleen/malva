import { computed, linkedSignal, signal, type Signal, type WritableSignal } from '@angular/core';
import type { CategoryEditableFields, CategoryRow } from '@malva/shared/contracts/categories';
import type { TaxSection, TaxTagCode, TaxTagUpdate } from '@malva/shared/contracts/tax-tags';
import { firstValueFrom } from 'rxjs';
import { editableFieldsOf, type CategorySave } from '../../../core/finance/category-save';
import { withSubcategories } from '../../../core/finance/category-sums';
import type { TaxDataService } from '../../../core/services/tax-data.service';
import type { TaxSectionsService } from '../../../core/services/tax-sections.service';
import type { TaxTagsService } from '../../../core/services/tax-tags.service';
import type { TranslationService } from '../../../core/services/translation.service';
import {
  taxPlainDescription,
  taxSectionDescription,
  type TaxDescription,
} from '../../../core/tax/tax-i18n';
import { TAX_EXCLUDED_CODE, effectiveTaxSection } from '../../../core/tax/tax-sections';
import { categoryColors } from '../../../core/utils/category-color';
import { compileCategory } from '../../../core/utils/category-matching';
import { traceIdOf, type RequestFailure } from '../../../core/utils/trace-id';
import {
  toCategorySaveError,
  type CategoryEditSource,
  type CategorySaveFailure,
} from './category-form.model';

/** The id of a category that is not stored yet. */
const NEW_CATEGORY_ID = -1;

export type TypeChoice = 'any' | 'expense' | 'income';

/** The `<select>` value of "as parent category" (no tag of its own). */
export const TAX_INHERIT = '';

/** A nullable text field is stored as NULL when empty. */
function nullIfEmpty(value: string | null): string | null {
  return value === null || value.trim() === '' ? null : value;
}

function typeChoiceOf(kind: 'expense' | 'income' | null): TypeChoice {
  if (kind === 'expense') return 'expense';
  if (kind === 'income') return 'income';
  return 'any';
}

/** What the form shows for the stored values; an untouched form must reproduce them. */
function normalizeFields(fields: CategoryEditableFields): CategoryEditableFields {
  return {
    ...fields,
    name: fields.name.trim(),
    number: nullIfEmpty(fields.number),
    pattern: nullIfEmpty(fields.pattern),
    comment: nullIfEmpty(fields.comment),
    account_category: nullIfEmpty(fields.account_category),
  };
}

function sameFields(a: CategoryEditableFields, b: CategoryEditableFields): boolean {
  return (Object.keys(a) as (keyof CategoryEditableFields)[]).every(
    (key: keyof CategoryEditableFields) => a[key] === b[key],
  );
}

export function taxSectionLabel(section: TaxSection): string {
  return `${section.code} – ${section.name}`;
}

interface OpenedTagSource {
  readonly tags: ReadonlyMap<number, TaxTagCode> | null;
  readonly sections: readonly TaxSection[] | null;
}

function isKnownTag(tag: TaxTagCode | null, sections: readonly TaxSection[] | null): boolean {
  return (
    tag === null ||
    tag === TAX_EXCLUDED_CODE ||
    sections === null ||
    sections.some((section: TaxSection): boolean => section.code === tag)
  );
}

/** A new category starts from prefilled values, an edit from the stored row. */
export type CategoryFormStart =
  | { readonly mode: 'create'; readonly initial: CategoryEditableFields }
  | { readonly mode: 'edit'; readonly category: CategoryRow };

export interface CategoryFormServices {
  readonly source: CategoryEditSource;
  readonly taxTags: TaxTagsService;
  readonly taxSections: TaxSectionsService;
  readonly taxData: TaxDataService;
  readonly i18n: TranslationService;
}

/**
 * One category being created or edited: what was typed, whether it can be saved, and the save. It is
 * not a component, so the input survives closing the panel that shows it. Made by `CategoryForms`.
 */
export class CategoryFormState {
  private readonly source: CategoryEditSource;
  private readonly taxTags: TaxTagsService;
  private readonly taxSections: TaxSectionsService;
  private readonly taxData: TaxDataService;
  private readonly i18n: TranslationService;
  private readonly initial: CategoryEditableFields;
  /** The values the edit started from; "changed" is measured against these. */
  private readonly baseline: CategoryEditableFields;
  private running: Promise<CategoryRow | null> | null = null;

  /** The category's id; negative while it is new. */
  readonly id: number;
  readonly isEdit: boolean;

  readonly name: WritableSignal<string>;
  readonly parentId: WritableSignal<number | null>;
  readonly pattern: WritableSignal<string>;
  readonly isRegex: WritableSignal<boolean>;
  readonly typeChoice: WritableSignal<TypeChoice>;
  readonly accountId: WritableSignal<number | null>;
  readonly accountCategory: WritableSignal<string>;
  readonly number: WritableSignal<string>;
  /** The category's own colour; `null` = as the parent category. */
  readonly color: WritableSignal<string | null>;
  readonly comment: WritableSignal<string>;
  readonly skipReports: WritableSignal<boolean>;

  /**
   * The tag stored when the edit started, captured as soon as the tags are known (`undefined` until
   * then). It is the update's `expected`, so a change made elsewhere meanwhile is a 409. Only when its
   * section is gone, because it was renamed in the panel next door, the current tag takes its place.
   */
  private readonly openedTag: Signal<TaxTagCode | null | undefined>;
  /** The user's pick (`''` = as parent); `null` = untouched, which shows the opened tag. */
  private readonly taxPick = signal<string | null>(null);
  /** A picked section may be renamed or deleted in the panel next door. */
  private readonly knownPick = computed<string | null>(() => {
    const pick: string | null = this.taxPick();
    return pick === null || pick === TAX_INHERIT || isKnownTag(pick, this.taxSections.sections())
      ? pick
      : null;
  });

  /** The `<select>` value: `''` (as parent), `'St-0'` or a section code. */
  readonly taxChoice = computed<string>(() => this.knownPick() ?? this.openedTag() ?? TAX_INHERIT);
  readonly taxLoading = computed<boolean>(
    () => this.openedTag() === undefined || this.taxSections.sections() === null,
  );
  /** The tags or sections are missing for good; the form cannot be saved without them. */
  readonly taxError = computed<RequestFailure | null>(() =>
    this.taxLoading() ? this.taxData.error() : null,
  );
  readonly taxSectionList = computed<readonly TaxSection[]>(
    () => this.taxSections.sections() ?? [],
  );

  /** What the chosen parent resolves to; `null` section with `excluded` false = nothing applies. */
  private readonly inherited = computed<{ section: TaxSection | null; excluded: boolean }>(() => {
    const tags: ReadonlyMap<number, TaxTagCode> | null = this.taxTags.tags();
    const sections: readonly TaxSection[] | null = this.taxSections.sections();
    const parentId: number | null = this.parentId();
    if (tags === null || sections === null || parentId === null) {
      return { section: null, excluded: false };
    }
    const byId: ReadonlyMap<number, CategoryRow> = new Map<number, CategoryRow>(
      this.source.categories().map((c: CategoryRow): [number, CategoryRow] => [c.id, c]),
    );
    const parent: CategoryRow | undefined = byId.get(parentId);
    if (parent === undefined) throw new Error(`parent category ${parentId} is not loaded`);
    const effective: ReturnType<typeof effectiveTaxSection> = effectiveTaxSection({
      category: parent,
      byId,
      tags,
      sections: new Map<string, TaxSection>(
        sections.map((s: TaxSection): [string, TaxSection] => [s.code, s]),
      ),
    });
    return {
      section: effective.section,
      excluded: effective.section === null && effective.sourceCategoryId !== null,
    };
  });

  readonly taxInheritLabel = computed<string>(() => {
    const inherited: { section: TaxSection | null; excluded: boolean } = this.inherited();
    if (inherited.section !== null) {
      return this.i18n.t('categories.edit.taxInherit', {
        section: taxSectionLabel(inherited.section),
      });
    }
    return this.i18n.t('categories.edit.taxInherit', {
      section: this.i18n.t(inherited.excluded ? 'tax.section.excluded' : 'categories.edit.taxNone'),
    });
  });

  readonly taxDescription = computed<TaxDescription>(() => {
    const choice: string = this.taxChoice();
    if (choice === TAX_EXCLUDED_CODE) {
      return taxPlainDescription(this.i18n.t('categories.edit.taxExcludedHint'));
    }
    if (choice === TAX_INHERIT) {
      const inherited: { section: TaxSection | null; excluded: boolean } = this.inherited();
      if (inherited.section !== null) return taxSectionDescription(inherited.section);
      return taxPlainDescription(
        this.i18n.t(
          inherited.excluded ? 'categories.edit.taxExcludedHint' : 'categories.edit.taxNoneHint',
        ),
      );
    }
    const section: TaxSection | undefined = this.taxSectionList().find(
      (s: TaxSection): boolean => s.code === choice,
    );
    if (section === undefined) throw new Error(`unknown tax section "${choice}"`);
    return taxSectionDescription(section);
  });

  /** The tag the form would save. */
  private readonly nextTag = computed<TaxTagCode | null>(() => {
    const choice: string = this.taxChoice();
    return choice === TAX_INHERIT ? null : choice;
  });

  /** The categories a parent may be picked from: in edit mode without the category and its subtree. */
  readonly parentCandidates = computed<readonly CategoryRow[]>(() => {
    const categories: readonly CategoryRow[] = this.source.categories();
    if (!this.isEdit) return categories;
    const excluded: ReadonlySet<number> = withSubcategories(this.id, categories);
    return categories.filter((category: CategoryRow) => !excluded.has(category.id));
  });

  /** The colour the chosen parent passes on; `null` = none. */
  readonly inheritedColor = computed<string | null>(() => {
    const parentId: number | null = this.parentId();
    if (parentId === null) return null;
    return categoryColors(this.source.categories()).get(parentId) ?? null;
  });

  readonly saving = signal<boolean>(false);
  readonly error = signal<CategorySaveFailure | null>(null);

  /** The form as the fields that would be saved. */
  readonly draft = computed<CategoryEditableFields>(() => {
    const type: TypeChoice = this.typeChoice();
    return {
      name: this.name().trim(),
      number: nullIfEmpty(this.number()),
      pattern: nullIfEmpty(this.pattern()),
      is_regex: this.isRegex(),
      kind: type === 'expense' ? 'expense' : type === 'income' ? 'income' : null,
      parent_id: this.parentId(),
      color: this.color(),
      comment: nullIfEmpty(this.comment()),
      account_id: this.accountId(),
      account_category: nullIfEmpty(this.accountCategory()),
      skip_in_reports: this.skipReports(),
    };
  });

  readonly changed = computed<boolean>(() => {
    const opened: TaxTagCode | null | undefined = this.openedTag();
    const tagChanged: boolean = opened !== undefined && this.nextTag() !== opened;
    return tagChanged || !sameFields(this.draft(), this.baseline);
  });

  readonly patternInvalid = computed<boolean>(
    () => 'invalid' in compileCategory(this.toRow(this.draft())),
  );
  readonly hasPattern = computed<boolean>(() => this.draft().pattern !== null);

  readonly canSave = computed<boolean>(
    () =>
      this.draft().name !== '' &&
      (!this.isEdit || this.changed()) &&
      !this.patternInvalid() &&
      !this.saving() &&
      !this.taxLoading() &&
      this.error()?.kind !== 'conflict',
  );

  constructor(
    private readonly start: CategoryFormStart,
    services: CategoryFormServices,
  ) {
    ({
      source: this.source,
      taxTags: this.taxTags,
      taxSections: this.taxSections,
      taxData: this.taxData,
      i18n: this.i18n,
    } = services);
    this.isEdit = start.mode === 'edit';
    this.id = start.mode === 'edit' ? start.category.id : NEW_CATEGORY_ID;
    this.initial = start.mode === 'edit' ? editableFieldsOf(start.category) : start.initial;
    this.baseline = normalizeFields(this.initial);
    this.name = signal<string>(this.initial.name);
    this.parentId = signal<number | null>(this.initial.parent_id);
    this.pattern = signal<string>(this.initial.pattern ?? '');
    this.isRegex = signal<boolean>(this.initial.is_regex);
    this.typeChoice = signal<TypeChoice>(typeChoiceOf(this.initial.kind));
    this.accountId = signal<number | null>(this.initial.account_id);
    this.accountCategory = signal<string>(this.initial.account_category ?? '');
    this.number = signal<string>(this.initial.number ?? '');
    this.color = signal<string | null>(this.initial.color);
    this.comment = signal<string>(this.initial.comment ?? '');
    this.skipReports = signal<boolean>(this.initial.skip_in_reports);
    this.openedTag = linkedSignal<OpenedTagSource, TaxTagCode | null | undefined>({
      source: (): OpenedTagSource => ({
        tags: this.taxTags.tags(),
        sections: this.taxSections.sections(),
      }),
      computation: ({ tags, sections }, previous): TaxTagCode | null | undefined => {
        const opened: TaxTagCode | null | undefined = previous?.value;
        if (opened !== undefined && isKnownTag(opened, sections)) return opened;
        return tags === null ? undefined : (tags.get(this.id) ?? null);
      },
    });
    // Captured now, not when something first asks for it.
    this.openedTag();
  }

  pickTax(choice: string): void {
    this.taxPick.set(choice);
  }

  /** Answers the category as stored, or `null` when it could not be saved; see {@link error}. */
  save(): Promise<CategoryRow | null> {
    if (this.running !== null) return this.running;
    if (!this.canSave()) return Promise.resolve(null);
    this.running = this.send().finally((): void => {
      this.running = null;
    });
    return this.running;
  }

  private async send(): Promise<CategoryRow | null> {
    const fields: CategoryEditableFields = this.draft();
    const next: TaxTagCode | null = this.nextTag();
    const save: CategorySave =
      this.start.mode === 'create'
        ? { kind: 'create', fields, taxTag: next }
        : {
            kind: 'update',
            category: this.start.category,
            next: fields,
            taxTag: this.taxTagUpdate(next),
          };
    this.saving.set(true);
    this.error.set(null);
    try {
      const row: CategoryRow = await firstValueFrom(this.source.saveCategory(save));
      this.taxTags.applySaved(row.id, next);
      return row;
    } catch (cause: unknown) {
      this.error.set({ kind: toCategorySaveError(cause), traceId: traceIdOf(cause) });
      return null;
    } finally {
      this.saving.set(false);
    }
  }

  /** `expected` is the tag the edit started from, not the live one, so a concurrent change 409s. */
  private taxTagUpdate(next: TaxTagCode | null): TaxTagUpdate {
    const expected: TaxTagCode | null | undefined = this.openedTag();
    if (expected === undefined) throw new Error('tax tags are not loaded');
    return { expected, next };
  }

  /** The form as a row, to match transactions with it. */
  toRow(fields: CategoryEditableFields): CategoryRow {
    return { id: this.id, ...fields };
  }
}
