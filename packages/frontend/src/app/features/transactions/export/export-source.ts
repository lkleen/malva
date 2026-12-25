import type { Signal } from '@angular/core';
import type { TaxSection } from '@malva/shared/contracts/tax-tags';
import type { TableViewId } from '@malva/shared/contracts/user-settings';
import type { RequestFailure } from '../../../core/utils/trace-id';
import type { ExportDocument, ExportOptions, ExportScope } from './export.model';

/** One of the contents the export dialog offers. */
export interface ExportSource {
  readonly view: TableViewId;
  /** The deepest category level for the detail-level slider; `null` without levels. */
  readonly maxDepth: Signal<number> | null;
  /**
   * The tax sections the report can be limited to, `null` until they are loaded; `null` itself when
   * it cannot be limited.
   */
  readonly taxSections: Signal<readonly TaxSection[] | null> | null;
  /** Why the tax sections are missing, when loading them failed; `null` like `taxSections`. */
  readonly taxSectionsError: Signal<RequestFailure | null> | null;
  /** Builds the document from the view's current state; called at preview and at export time. */
  build(options: ExportOptions, scope: ExportScope): ExportDocument;
}
