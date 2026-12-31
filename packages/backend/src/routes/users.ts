import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type { AppUser, UserRoleRequest } from '@malva/shared/contracts/user';
import type { DataSource } from '../config/config';
import { getLogger } from '../logging/logger';
import type { AppUserRepository } from '../repositories/app-user';
import { LastOwnerError, UnknownUserError } from '../repositories/repository-errors';
import { requirePostgres, sendUserError } from './user-error';
import { respondWithValidationError } from './zod-validation';

export interface UsersRouterDeps {
  readonly appUsers: Pick<AppUserRepository, 'list' | 'setRole' | 'remove'>;
  readonly dataSource: DataSource;
}

const UserRoleSchema: z.ZodType<UserRoleRequest> = z
  .object({ role: z.enum(['owner', 'editor', 'viewer']) })
  .strict();

/** The decoded `:username`; Express answers a broken escape with `400`. */
function usernameOf(req: Request): string {
  const username: unknown = req.params['username'];
  if (typeof username !== 'string') throw new Error('The route has no :username');
  return username;
}

/**
 * `/api/users` — the users and open access requests, for owners only (mounted behind
 * `requireRole('owner')`). With demo/local data every route answers `409 demo-mode`/`local-mode`.
 * Usernames are never logged.
 */
export function createUsersRouter(deps: UsersRouterDeps): Router {
  const router = Router();

  router.use(requirePostgres(deps.dataSource));

  router.get('/', (_req: Request, res: Response, next: NextFunction): void => {
    deps.appUsers
      .list()
      .then((users: AppUser[]): void => {
        res.json(users);
      })
      .catch(next);
  });

  /** Runs a change of a user; `204`, or the status of its known errors. */
  async function change(res: Response, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error: unknown) {
      if (error instanceof UnknownUserError) sendUserError(res, 404, 'unknown-user');
      else if (error instanceof LastOwnerError) sendUserError(res, 409, 'last-owner');
      else throw error;
      return;
    }
    res.status(204).send();
  }

  router.put('/:username', (req: Request, res: Response, next: NextFunction): void => {
    const parsed = UserRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      respondWithValidationError(res, parsed.error);
      return;
    }
    const { role } = parsed.data;
    change(res, async (): Promise<void> => {
      await deps.appUsers.setRole(usernameOf(req), role);
      getLogger().info('The role of a user was set');
    }).catch(next);
  });

  router.delete('/:username', (req: Request, res: Response, next: NextFunction): void => {
    change(res, async (): Promise<void> => {
      await deps.appUsers.remove(usernameOf(req));
      getLogger().info('A user or access request was removed');
    }).catch(next);
  });

  return router;
}
