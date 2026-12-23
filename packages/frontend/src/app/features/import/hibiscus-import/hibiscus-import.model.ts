import { HttpErrorResponse } from '@angular/common/http';
import type { HibiscusSource, ImportError } from '@malva/shared/contracts/import';
import type { TranslationKey } from '../../../core/models/translation.model';
import { type RequestFailure, traceIdOf } from '../../../core/utils/trace-id';

/** The form's fields as typed. */
export interface HibiscusDraft {
  readonly host: string;
  readonly port: string;
  readonly name: string;
  readonly user: string;
  readonly password: string;
}

export type HibiscusField = keyof HibiscusDraft;
export type HibiscusProblem = HibiscusField;

export const DEFAULT_HIBISCUS_PORT = '3306';
export const DEFAULT_HIBISCUS_NAME = 'hibiscus';
export const LOCAL_HOST = '127.0.0.1';

/** An empty form; in `local` mode the host defaults to this machine. */
export function emptyHibiscusDraft(local: boolean): HibiscusDraft {
  return {
    host: local ? LOCAL_HOST : '',
    port: DEFAULT_HIBISCUS_PORT,
    name: DEFAULT_HIBISCUS_NAME,
    user: '',
    password: '',
  };
}

/** The fields that block a test or an import. */
export function hibiscusProblems(draft: HibiscusDraft): HibiscusProblem[] {
  const problems: HibiscusProblem[] = [];
  if (draft.host.trim() === '') problems.push('host');
  const port = Number(draft.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push('port');
  if (draft.name.trim() === '') problems.push('name');
  if (draft.user.trim() === '') problems.push('user');
  // An empty password is allowed: a Hibiscus database may have none.
  return problems;
}

export function hibiscusSourceOf(draft: HibiscusDraft): HibiscusSource {
  return {
    host: draft.host.trim(),
    port: Number(draft.port),
    name: draft.name.trim(),
    user: draft.user.trim(),
    password: draft.password,
  };
}

const IMPORT_ERRORS: readonly ImportError['error'][] = [
  'not-empty',
  'demo-mode',
  'busy',
  'host-not-allowed',
  'source-failed',
];

/** The `ImportError` an HTTP failure carried, or `null` for any other failure. */
export function importErrorOf(failure: unknown): ImportError | null {
  if (!(failure instanceof HttpErrorResponse)) return null;
  const body: unknown = failure.error;
  if (typeof body !== 'object' || body === null || !('error' in body)) return null;
  const code = IMPORT_ERRORS.find((known: ImportError['error']) => known === body.error);
  if (code === undefined) return null;
  return 'message' in body && typeof body.message === 'string'
    ? { error: code, message: body.message }
    : { error: code };
}

/** A failure shown to the user: a translation key plus the server's detail, when it sent one. */
export interface ImportFailure extends RequestFailure {
  readonly key: TranslationKey;
  readonly detail: string;
}

export function importFailureOf(failure: unknown): ImportFailure {
  const error: ImportError | null = importErrorOf(failure);
  const detail: string = error?.message ?? '–';
  const traceId: string | null = traceIdOf(failure);
  switch (error?.error) {
    case 'not-empty':
      return { key: 'import.error.notEmpty', detail, traceId };
    case 'demo-mode':
      return { key: 'import.error.demo', detail, traceId };
    case 'busy':
      return { key: 'import.error.busy', detail, traceId };
    case 'host-not-allowed':
      return { key: 'import.error.host', detail, traceId };
    case 'source-failed':
      return { key: 'import.error.source', detail, traceId };
    default:
      return { key: 'import.error.failed', detail, traceId };
  }
}
