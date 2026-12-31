import { HttpErrorResponse } from '@angular/common/http';
import type { UserError } from '@malva/shared/contracts/user';
import type { TranslationKey } from '../../../core/models/translation.model';
import { traceIdOf } from '../../../core/utils/trace-id';
import { userErrorOf } from '../../../core/utils/user-errors';

export interface UsersFailure {
  readonly key: TranslationKey;
  /** Fills `{user}`; empty for a failed list load, whose texts name nobody. */
  readonly user: string;
  readonly traceId: string | null;
}

/** Codes that mean the same for the list and for a change. */
const SHARED_KEYS: Partial<Record<UserError['error'], TranslationKey>> = {
  'role-not-sufficient': 'settings.users.error.role',
  'access-required': 'settings.users.error.access',
  'demo-mode': 'settings.users.error.demo',
  'local-mode': 'settings.users.error.local',
};

const CHANGE_KEYS: Partial<Record<UserError['error'], TranslationKey>> = {
  ...SHARED_KEYS,
  'last-owner': 'settings.users.error.lastOwner',
  'unknown-user': 'settings.users.error.unknownUser',
};

function isUnreachable(failure: unknown): boolean {
  return failure instanceof HttpErrorResponse && failure.status === 0;
}

/** Why the change to `user` failed. */
export function changeFailureOf(failure: unknown, user: string): UsersFailure {
  const code: UserError['error'] | null = userErrorOf(failure);
  const fallback: TranslationKey = isUnreachable(failure)
    ? 'settings.users.error.network'
    : 'settings.users.error.failed';
  const key: TranslationKey = (code === null ? undefined : CHANGE_KEYS[code]) ?? fallback;
  return { key, user, traceId: traceIdOf(failure) };
}

/** Why the list of users could not be loaded. */
export function loadFailureOf(failure: unknown): UsersFailure {
  const code: UserError['error'] | null = userErrorOf(failure);
  const fallback: TranslationKey = isUnreachable(failure)
    ? 'settings.users.error.loadNetwork'
    : 'settings.users.error.loadFailed';
  const key: TranslationKey = (code === null ? undefined : SHARED_KEYS[code]) ?? fallback;
  return { key, user: '', traceId: traceIdOf(failure) };
}
