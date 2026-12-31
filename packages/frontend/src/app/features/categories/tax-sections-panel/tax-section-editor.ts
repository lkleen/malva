import {
  DestroyRef,
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
  type Signal,
  type WritableSignal,
} from '@angular/core';
import type { TaxSection, TaxSectionCode, TaxTagCode } from '@malva/shared/contracts/tax-tags';
import { firstValueFrom, map, type Observable } from 'rxjs';
import { type Draft, DraftGuard } from '../../../core/drafts/draft-guard';
import type { TranslationKey } from '../../../core/models/translation.model';
import { MeService } from '../../../core/services/me.service';
import { TaxDataService } from '../../../core/services/tax-data.service';
import { TaxSectionsService } from '../../../core/services/tax-sections.service';
import { TaxTagsService } from '../../../core/services/tax-tags.service';
import { TranslationService } from '../../../core/services/translation.service';
import { type RequestFailure, traceIdOf } from '../../../core/utils/trace-id';
import {
  EMPTY_DRAFT,
  codeProblem,
  draftOf,
  sameSection,
  sectionOf,
  toTaxSectionRowError,
  type TaxSectionCodeProblem,
  type TaxSectionDraft,
  type TaxSectionDraftField,
  type TaxSectionRowError,
  type TaxSectionRowFailure,
} from './tax-section.model';

/** The row key of the unsaved new section; never a valid code (no NUL in codes). */
const NEW_KEY = '\u0000new';

/** The row being edited: an existing section (as the edit started from it) or a new one. */
type OpenRow =
  | { readonly kind: 'none' }
  | { readonly kind: 'existing'; readonly original: TaxSection }
  | { readonly kind: 'new' };

export interface TaxSectionRowView {
  readonly key: string;
  /** `null` for the new, unsaved section. */
  readonly section: TaxSection | null;
  readonly open: boolean;
}

const NONE: OpenRow = { kind: 'none' };

const CODE_PROBLEM_KEYS: Readonly<Record<TaxSectionCodeProblem, TranslationKey>> = {
  required: 'categories.taxSections.codeRequired',
  pattern: 'categories.taxSections.codePattern',
  reserved: 'categories.taxSections.codeReserved',
  duplicate: 'categories.taxSections.codeDuplicate',
};

/**
 * The tax sections and the one being edited. One is open at a time; leaving it with unsaved changes
 * asks first. Every change goes through {@link TaxSectionsService}, so only the server's answers
 * change the list. Provided by the view, so the input survives closing the panel.
 */
@Injectable()
export class TaxSectionEditor {
  readonly i18n = inject(TranslationService);
  private readonly taxSections = inject(TaxSectionsService);
  private readonly taxTags = inject(TaxTagsService);
  private readonly taxData: TaxDataService = inject(TaxDataService);
  private readonly guard = inject(DraftGuard);
  private readonly me = inject(MeService);

  readonly sections: Signal<readonly TaxSection[] | null> = this.taxSections.sections;
  readonly loadError: Signal<RequestFailure | null> = this.taxData.sectionsError;
  readonly usageError: Signal<RequestFailure | null> = this.taxData.tagsError;

  readonly openRow: WritableSignal<OpenRow> = signal<OpenRow>(NONE);
  readonly draft: WritableSignal<TaxSectionDraft> = signal<TaxSectionDraft>(EMPTY_DRAFT);
  /** Code and name show "required" only once left empty. */
  private readonly touched: WritableSignal<ReadonlySet<TaxSectionDraftField>> = signal<
    ReadonlySet<TaxSectionDraftField>
  >(new Set<TaxSectionDraftField>());
  /** A request of the open row (save, delete, load latest) is in flight. */
  readonly busy: WritableSignal<boolean> = signal<boolean>(false);
  readonly error: WritableSignal<TaxSectionRowFailure | null> = signal<TaxSectionRowFailure | null>(
    null,
  );
  /** The open row was saved and not changed since. */
  readonly saved: WritableSignal<boolean> = signal<boolean>(false);
  /** Set when a new section was started, cleared once its code has the focus. */
  readonly focusRequest = signal<boolean>(false);
  private running: Promise<boolean> | null = null;

  /** How many categories are tagged with each code; `null` until the tags are loaded. */
  private readonly usage: Signal<ReadonlyMap<TaxTagCode, number> | null> = computed(
    (): ReadonlyMap<TaxTagCode, number> | null => {
      const tags: ReadonlyMap<number, TaxTagCode> | null = this.taxTags.tags();
      if (tags === null) return null;
      const counts: Map<TaxTagCode, number> = new Map<TaxTagCode, number>();
      for (const code of tags.values()) counts.set(code, (counts.get(code) ?? 0) + 1);
      return counts;
    },
  );

  readonly rows: Signal<readonly TaxSectionRowView[]> = computed(
    (): readonly TaxSectionRowView[] => {
      const open: OpenRow = this.openRow();
      const openCode: TaxSectionCode | null = open.kind === 'existing' ? open.original.code : null;
      const existing: TaxSectionRowView[] = (this.sections() ?? []).map(
        (section: TaxSection): TaxSectionRowView => ({
          key: section.code,
          section,
          open: section.code === openCode,
        }),
      );
      return open.kind === 'new'
        ? [{ key: NEW_KEY, section: null, open: true }, ...existing]
        : existing;
    },
  );

  private readonly next: Signal<TaxSection> = computed((): TaxSection => sectionOf(this.draft()));

  readonly dirty: Signal<boolean> = computed((): boolean => {
    const open: OpenRow = this.openRow();
    if (open.kind === 'none') return false;
    const start: TaxSection = sectionOf(open.kind === 'new' ? EMPTY_DRAFT : draftOf(open.original));
    return !sameSection(this.next(), start);
  });

  private readonly codeProblem: Signal<TaxSectionCodeProblem | null> = computed(
    (): TaxSectionCodeProblem | null => {
      const open: OpenRow = this.openRow();
      const ownCode: TaxSectionCode | null = open.kind === 'existing' ? open.original.code : null;
      const taken: Set<TaxSectionCode> = new Set<TaxSectionCode>(
        (this.sections() ?? [])
          .map((s: TaxSection): TaxSectionCode => s.code)
          .filter((code: TaxSectionCode): boolean => code !== ownCode),
      );
      const code: TaxSectionCode = this.next().code;
      if (this.error()?.kind === 'duplicate' && code !== ownCode) return 'duplicate';
      return codeProblem(code, taken);
    },
  );

  /** The code error to show: "required" only after the field was left empty. */
  readonly codeErrorKey: Signal<TranslationKey | null> = computed((): TranslationKey | null => {
    const problem: TaxSectionCodeProblem | null = this.codeProblem();
    if (problem === null) return null;
    if (problem === 'required' && !this.touched().has('code')) return null;
    return CODE_PROBLEM_KEYS[problem];
  });

  /**
   * The id under the code field: only when the server refused the code as taken; the other code
   * problems are found in the browser.
   */
  readonly codeTraceId: Signal<string | null> = computed((): string | null => {
    const failure: TaxSectionRowFailure | null = this.error();
    return failure?.kind === 'duplicate' && this.codeProblem() === 'duplicate'
      ? failure.traceId
      : null;
  });

  readonly nameMissing: Signal<boolean> = computed(
    (): boolean => this.next().name === '' && this.touched().has('name'),
  );

  readonly canSave: Signal<boolean> = computed(
    (): boolean =>
      this.dirty() &&
      this.codeProblem() === null &&
      this.next().name !== '' &&
      !this.busy() &&
      this.error()?.kind !== 'conflict',
  );

  /** The usage line under the open row's form. */
  readonly usageText: Signal<string | null> = computed((): string | null => {
    const open: OpenRow = this.openRow();
    if (open.kind === 'new') return this.i18n.t('categories.taxSections.newHint');
    if (open.kind === 'none') return null;
    const count: number | null = this.usageOf(open.original.code);
    if (count === null) return null;
    if (count === 0) return this.i18n.t('categories.taxSections.notUsed');
    if (count === 1) return this.i18n.t('categories.taxSections.usedByOne');
    return this.i18n.t('categories.taxSections.usedBy', { count });
  });

  /** The message of a failed request of the open row; conflicts get their own banner. */
  readonly errorText: Signal<string | null> = computed((): string | null => {
    const error: TaxSectionRowError | null = this.error()?.kind ?? null;
    if (error === null || error === 'conflict' || error === 'duplicate') return null;
    if (error === 'generic') return this.i18n.t('categories.taxSections.error');
    const open: OpenRow = this.openRow();
    if (open.kind !== 'existing') throw new Error('only a stored section can be in use');
    const count: number = this.usageOf(open.original.code) ?? 0;
    // The tags are reloaded when the server says "in use"; until then the count may be stale.
    if (count === 0) return this.i18n.t('categories.taxSections.inUseUnknown');
    if (count === 1) return this.i18n.t('categories.taxSections.inUseOne');
    return this.i18n.t('categories.taxSections.inUse', { count });
  });

  private readonly guarded: Draft = {
    subject: computed((): string => {
      const { code, name } = this.next();
      return name || code || this.i18n.t('categories.taxSections.untitled');
    }),
    dirty: this.dirty,
    saving: this.busy,
    // The input may be gone already, when the role was taken away while the question was open.
    save: (): Promise<boolean> => (this.dirty() ? this.save() : Promise.resolve(true)),
    discard: (): void => this.collapse(),
  };

  constructor() {
    inject(DestroyRef).onDestroy(this.guard.register(this.guarded));
    // Input that can no longer be saved must not keep the user on the page.
    effect((): void => {
      if (!this.me.canEdit()) untracked((): void => this.collapse());
    });
  }

  usageOf(code: TaxSectionCode): number | null {
    const usage: ReadonlyMap<TaxTagCode, number> | null = this.usage();
    return usage === null ? null : (usage.get(code) ?? 0);
  }

  /** The code the row's head shows: the draft's while the row is open. */
  headCode(row: TaxSectionRowView): string {
    if (row.open) return this.draft().code.trim();
    if (row.section === null) throw new Error('the new section is always open');
    return row.section.code;
  }

  headName(row: TaxSectionRowView): string {
    if (row.open) return this.draft().name.trim();
    if (row.section === null) throw new Error('the new section is always open');
    return row.section.name;
  }

  headForm(row: TaxSectionRowView): string {
    if (row.open) return this.draft().form.trim();
    if (row.section === null) throw new Error('the new section is always open');
    return row.section.form ?? '';
  }

  async toggle(row: TaxSectionRowView): Promise<void> {
    if (!(await this.mayLeave())) return;
    if (row.open) {
      this.collapse();
      return;
    }
    if (row.section === null) throw new Error('the new section is always open');
    const code: TaxSectionCode = row.section.code;
    const section: TaxSection | undefined = this.sections()?.find(
      (s: TaxSection): boolean => s.code === code,
    );
    if (!section) throw new Error(`tax section "${code}" is not loaded`);
    this.openExisting(section);
  }

  async startNew(): Promise<void> {
    if (!(await this.mayLeave())) return;
    this.reset({ kind: 'new' }, EMPTY_DRAFT);
    this.focusRequest.set(true);
  }

  /** Cancel is an explicit discard: the row closes without asking. */
  cancel(): void {
    if (this.busy()) throw new Error('cannot cancel while a request is in flight');
    this.collapse();
  }

  edit(field: TaxSectionDraftField, value: string): void {
    this.draft.update((d: TaxSectionDraft): TaxSectionDraft => ({ ...d, [field]: value }));
    this.saved.set(false);
    // A conflict stays until the latest version is loaded; everything else was about the old input.
    if (this.error()?.kind !== 'conflict') this.error.set(null);
  }

  touch(field: TaxSectionDraftField): void {
    this.touched.update(
      (fields: ReadonlySet<TaxSectionDraftField>): ReadonlySet<TaxSectionDraftField> =>
        new Set<TaxSectionDraftField>([...fields, field]),
    );
  }

  /** Resolves to whether it was saved; answers the running save while there is one. */
  save(): Promise<boolean> {
    if (this.running !== null) return this.running;
    if (!this.canSave()) return Promise.resolve(false);
    this.running = this.send().finally((): void => {
      this.running = null;
    });
    return this.running;
  }

  private send(): Promise<boolean> {
    const open: OpenRow = this.openRow();
    const next: TaxSection = this.next();
    const request: Observable<TaxSection> =
      open.kind === 'new'
        ? this.taxSections.create(next)
        : open.kind === 'existing'
          ? this.taxSections
              .update(open.original.code, { expected: open.original, next })
              .pipe(map((): TaxSection => next))
          : this.noOpenRow();
    return this.run(request, (stored: TaxSection): void => {
      this.openExisting(stored);
      this.saved.set(true);
    });
  }

  /** Delete for a stored section; Discard for the new one (nothing is stored yet). */
  remove(): void {
    const open: OpenRow = this.openRow();
    if (open.kind === 'new') {
      this.collapse();
      return;
    }
    if (open.kind !== 'existing') throw new Error('no tax section is open');
    if (this.busy()) return;
    void this.run(this.taxSections.remove(open.original.code), (): void => this.collapse());
  }

  /** After a conflict: reloads the sections and reopens the row with the stored values. */
  loadLatest(): void {
    const open: OpenRow = this.openRow();
    if (open.kind !== 'existing') throw new Error('only a stored section can conflict');
    if (this.busy()) return;
    const code: TaxSectionCode = open.original.code;
    void this.run(this.taxSections.load(), (): void => {
      const fresh: TaxSection | undefined = this.sections()?.find(
        (s: TaxSection): boolean => s.code === code,
      );
      // Deleted elsewhere: nothing left to edit.
      if (fresh) this.openExisting(fresh);
      else this.collapse();
    });
  }

  /** Resolves to whether the request succeeded. */
  private async run<T>(request: Observable<T>, done: (value: T) => void): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const value: T = await firstValueFrom(request);
      this.busy.set(false);
      done(value);
      return true;
    } catch (cause: unknown) {
      this.busy.set(false);
      const error: TaxSectionRowError = toTaxSectionRowError(cause);
      this.error.set({ kind: error, traceId: traceIdOf(cause) });
      // The server knows a tag the loaded tags do not: refresh the counts.
      if (error === 'in-use') this.taxData.reloadTags();
      return false;
    }
  }

  private mayLeave(): Promise<boolean> {
    return this.busy() ? Promise.resolve(false) : this.guard.mayLeave(this.guarded);
  }

  private openExisting(section: TaxSection): void {
    this.reset({ kind: 'existing', original: section }, draftOf(section));
  }

  private collapse(): void {
    this.reset(NONE, EMPTY_DRAFT);
  }

  private reset(open: OpenRow, draft: TaxSectionDraft): void {
    this.openRow.set(open);
    this.draft.set(draft);
    this.touched.set(new Set<TaxSectionDraftField>());
    this.error.set(null);
    this.saved.set(false);
  }

  private noOpenRow(): never {
    throw new Error('no tax section is open');
  }
}
