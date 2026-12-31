import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AppUser, Me, Role, UserError } from '@malva/shared/contracts/user';
import type { Config } from '../config/config';
import type { AppUserRepository } from '../repositories/app-user';
import type { DatabaseConnectionRepository } from '../repositories/database-connection';

/** What the signed-in user may do right now. */
export type Access = Pick<Me, 'role' | 'accessRequested'>;

/** Looks up a user's access; reads the stored state every time, nothing is cached. */
export type AccessResolver = (username: string) => Promise<Access>;

export interface AccessResolverDeps {
  readonly config: Pick<Config, 'DATA_SOURCE' | 'INITIAL_OWNER'>;
  readonly appUsers: Pick<AppUserRepository, 'find'>;
  readonly databaseConnection: Pick<DatabaseConnectionRepository, 'get'>;
}

/** The minimum roles of a router whose routes don't set their own. */
export interface ReadWriteRoles {
  /** For `GET` and `HEAD`. */
  readonly read: Role;
  /** For every other method. */
  readonly write: Role;
}

/** Each role includes the ones with a lower rank. */
const RANK: Readonly<Record<Role, number>> = { viewer: 1, editor: 2, owner: 3 };

/**
 * The one place that decides who has which role:
 * - `postgres` without a stored database connection: exactly `INITIAL_OWNER` is owner and nobody
 *   else has a role, whatever `app_users` holds;
 * - `postgres` with a stored connection: only `app_users` counts, `INITIAL_OWNER` has no effect;
 * - `local`/`demo`: `appUsers` answers with the fixed owner.
 */
export function createAccessResolver(deps: AccessResolverDeps): AccessResolver {
  const { config, appUsers, databaseConnection } = deps;
  return async (username: string): Promise<Access> => {
    const inSetup: boolean =
      config.DATA_SOURCE === 'postgres' && (await databaseConnection.get()) === null;
    if (inSetup && username === config.INITIAL_OWNER) {
      return { role: 'owner', accessRequested: false };
    }
    const user: AppUser | null = await appUsers.find(username);
    return {
      role: inSetup || user === null ? null : user.role,
      accessRequested: user !== null && user.role === null,
    };
  };
}

/** The signed-in user, set by the auth middleware; throws when it did not run. */
export function userOf(res: Response): string {
  const user: unknown = res.locals['user'];
  if (typeof user !== 'string') throw new Error('This must run after the auth middleware');
  return user;
}

/** The access set by the access middleware; throws when it did not run. */
export function accessOf(res: Response): Access {
  const access: Access | undefined = res.locals['access'] as Access | undefined;
  if (access === undefined) throw new Error('This must run after the access middleware');
  return access;
}

/**
 * Resolves the signed-in user's access on every request, so a changed or removed role applies to
 * the next one, and puts it in `res.locals.access`. It refuses nobody: `requireRole` does. A failing
 * lookup ends the request.
 */
export function createAccessMiddleware(resolveAccess: AccessResolver): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    resolveAccess(userOf(res)).then((access: Access): void => {
      res.locals['access'] = access;
      next();
    }, next);
  };
}

/** Why `role` may not do what needs `minimum`; `null` when it may. */
export function accessErrorOf(
  role: Role | null,
  minimum: Role,
): Extract<UserError['error'], 'access-required' | 'role-not-sufficient'> | null {
  if (role === null) return 'access-required';
  // Written so that a value that is no known role is refused.
  return RANK[role] >= RANK[minimum] ? null : 'role-not-sufficient';
}

/** Lets only users with at least the role `minimum` through; anyone else gets `403`. */
export function requireRole(minimum: Role): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const error: UserError['error'] | null = accessErrorOf(accessOf(res).role, minimum);
    if (error === null) {
      next();
      return;
    }
    const body: UserError = { error };
    res.status(403).json(body);
  };
}

/** `requireRole` by method: `GET` and `HEAD` are reads, every other method is a write. */
export function requireReadWriteRole(roles: ReadWriteRoles): RequestHandler {
  const read: RequestHandler = requireRole(roles.read);
  const write: RequestHandler = requireRole(roles.write);
  return (req: Request, res: Response, next: NextFunction): void => {
    const isRead: boolean = req.method === 'GET' || req.method === 'HEAD';
    (isRead ? read : write)(req, res, next);
  };
}
