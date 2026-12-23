import { HttpErrorResponse } from '@angular/common/http';
import type { StatementImportError } from '@malva/shared/contracts/statements';
import type { TranslationKey } from '../../../core/models/translation.model';
import { type RequestFailure, traceIdOf } from '../../../core/utils/trace-id';

/** The most files one import takes (the backend limit). */
export const CAMT_MAX_FILES = 20;

const CAMT_ERRORS: readonly StatementImportError['error'][] = [
  'invalid-xml',
  'unsupported-format',
  'invalid-statement',
  'ambiguous-account',
  'demo-mode',
  'busy',
];

/** The `StatementImportError` an HTTP failure carried, or `null` for any other failure. */
export function camtErrorOf(failure: unknown): StatementImportError | null {
  if (!(failure instanceof HttpErrorResponse)) return null;
  const body: unknown = failure.error;
  if (typeof body !== 'object' || body === null || !('error' in body)) return null;
  const code: StatementImportError['error'] | undefined = CAMT_ERRORS.find(
    (known: StatementImportError['error']): boolean => known === body.error,
  );
  if (code === undefined) return null;
  return {
    error: code,
    ...('file' in body && typeof body.file === 'string' ? { file: body.file } : {}),
    ...('message' in body && typeof body.message === 'string' ? { message: body.message } : {}),
  };
}

/** A failure shown to the user: a translation key plus the file it concerns, when known. */
export interface CamtFailure extends RequestFailure {
  readonly key: TranslationKey;
  /** The file name, or `null` when the failure is not about one file. */
  readonly file: string | null;
}

export function camtFailureOf(failure: unknown): CamtFailure {
  const error: StatementImportError | null = camtErrorOf(failure);
  const file: string | null = error?.file ?? null;
  const traceId: string | null = traceIdOf(failure);
  if (failure instanceof HttpErrorResponse && failure.status === 413) {
    return { key: 'import.camt.error.tooLarge', file, traceId };
  }
  switch (error?.error) {
    case 'invalid-xml':
      return { key: 'import.camt.error.invalidXml', file, traceId };
    case 'unsupported-format':
      return { key: 'import.camt.error.unsupportedFormat', file, traceId };
    case 'invalid-statement':
      return { key: 'import.camt.error.invalidStatement', file, traceId };
    case 'ambiguous-account':
      return { key: 'import.camt.error.ambiguousAccount', file, traceId };
    case 'demo-mode':
      return { key: 'import.camt.error.demo', file, traceId };
    case 'busy':
      return { key: 'import.camt.error.busy', file, traceId };
    default:
      return { key: 'import.camt.error.failed', file, traceId };
  }
}
