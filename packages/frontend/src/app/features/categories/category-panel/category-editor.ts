import {
  DestroyRef,
  Injectable,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TaxTagCode } from '@malva/shared/contracts/tax-tags';
import { type Draft, DraftGuard } from '../../../core/drafts/draft-guard';
import { FinanceStore } from '../../../core/finance/finance.store';
import { SelectionStore } from '../../../core/finance/selection.store';
import { MeService } from '../../../core/services/me.service';
import { TaxDataService } from '../../../core/services/tax-data.service';
import { TaxTagsService } from '../../../core/services/tax-tags.service';
import { DockingController } from '../../../shared/docking/docking.controller';
import type { CategoryFormState } from '../category-form/category-form-state';
import { CategoryForms } from '../category-form/category-forms.service';

/** The panel's id in the categories view. */
export const CATEGORY_PANEL_ID = 'category';

interface FormSource {
  readonly row: CategoryRow | null;
  readonly tags: ReadonlyMap<number, TaxTagCode> | null;
  readonly version: number;
}

/**
 * The category being edited in the categories view. Provided by the view, so the input survives
 * moving, hiding and closing the panel. Untouched, the form follows what is stored; once something
 * was typed it keeps the values it started from until it is saved or discarded.
 */
@Injectable()
export class CategoryEditor {
  private readonly forms = inject(CategoryForms);
  private readonly finance = inject(FinanceStore);
  private readonly selection = inject(SelectionStore);
  private readonly taxTags = inject(TaxTagsService);
  private readonly taxData = inject(TaxDataService);
  private readonly docking = inject(DockingController);
  private readonly guard = inject(DraftGuard);
  private readonly me = inject(MeService);

  /** Bumped to start over from the stored values. */
  private readonly version = signal<number>(0);

  private readonly form = linkedSignal<FormSource, CategoryFormState | null>({
    source: (): FormSource => ({
      row: this.selection.category(),
      tags: this.taxTags.tags(),
      version: this.version(),
    }),
    computation: (source: FormSource, previous): CategoryFormState | null => {
      const { row, version } = source;
      if (row === null) return null;
      return untracked((): CategoryFormState => {
        const kept: CategoryFormState | null = previous?.value ?? null;
        const same: boolean = kept?.id === row.id && previous?.source.version === version;
        if (kept !== null && same && (kept.changed() || kept.saving())) return kept;
        return this.forms.edit(row);
      });
    },
  });
  /** `null` while no category is chosen. */
  readonly state = this.form.asReadonly();

  /** Set by a command, cleared by the panel once the name has the focus. */
  readonly focusRequest = signal<boolean>(false);

  private readonly draft: Draft = {
    subject: computed<string>(() => this.selection.category()?.name ?? ''),
    dirty: computed<boolean>(() => this.state()?.changed() ?? false),
    saving: computed<boolean>(() => this.state()?.saving() ?? false),
    // The input may be gone already, when the role was taken away while the question was open.
    save: (): Promise<boolean> => (this.draft.dirty() ? this.save() : Promise.resolve(true)),
    discard: (): void => this.discard(),
  };

  constructor() {
    inject(DestroyRef).onDestroy(this.guard.register(this.draft));
    // Input that can no longer be saved must not keep the user on the page.
    effect((): void => {
      if (!this.me.canEdit()) untracked((): void => this.discard());
    });
  }

  /** Makes a category the edited one, unless the user wants to keep editing the current one. */
  async activate(id: number): Promise<boolean> {
    if (id === this.selection.categoryId()) return true;
    if (!(await this.guard.mayLeave(this.draft))) return false;
    this.selection.categoryId.set(id);
    return true;
  }

  /** The Edit command: shows the category in the panel, ready for input. */
  async open(id: number): Promise<void> {
    if (!(await this.activate(id))) return;
    this.docking.showPanel(CATEGORY_PANEL_ID);
    this.focusRequest.set(true);
  }

  /** Resolves to whether it was saved. */
  async save(): Promise<boolean> {
    const state: CategoryFormState | null = this.state();
    if (state === null) throw new Error('no category to save');
    const saved: boolean = (await state.save()) !== null;
    // The next edit starts from what is stored now.
    if (saved) this.discard();
    return saved;
  }

  discard(): void {
    this.version.update((version: number): number => version + 1);
  }

  /** After a conflict: gives the input up for what is stored now. */
  loadCurrent(): void {
    this.discard();
    this.finance.reload();
    this.taxData.reloadTags();
  }
}
