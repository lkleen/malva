import { HttpErrorResponse } from '@angular/common/http';
import type { TransactionAssignConflict } from '@malva/shared/contracts/transactions';
import { type RequestFailure } from '../../../core/utils/trace-id';

/** Why a save failed: the row changed elsewhere (409), or anything else. */
export type SaveError = 'conflict' | 'generic';

export interface SaveFailure extends RequestFailure {
  readonly kind: SaveError;
}

export function toSaveError(cause: unknown): SaveError {
  return cause instanceof HttpErrorResponse && cause.status === 409 ? 'conflict' : 'generic';
}

/** How many rows a `409` reported as changed elsewhere; `null` when the body does not say. */
export function conflictCountOf(cause: unknown): number | null {
  if (!(cause instanceof HttpErrorResponse) || cause.status !== 409) return null;
  const body: Partial<TransactionAssignConflict> | null =
    cause.error as Partial<TransactionAssignConflict> | null;
  return body?.error === 'conflict' && Array.isArray(body.conflictIds)
    ? body.conflictIds.length
    : null;
}
