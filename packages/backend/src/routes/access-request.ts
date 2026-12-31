import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { DataSource } from '../config/config';
import { accessOf, userOf } from '../middleware/access';
import type { AppUserRepository } from '../repositories/app-user';
import { requirePostgres } from './user-error';

export interface AccessRequestRouterDeps {
  readonly appUsers: Pick<AppUserRepository, 'requestAccess'>;
  readonly dataSource: DataSource;
}

/**
 * `POST /api/access-request` — the signed-in user asks for access; `204`, also when they asked
 * before or have a role already, which changes nothing. `409 demo-mode`/`local-mode` where nobody
 * can be given access.
 */
export function createAccessRequestRouter(deps: AccessRequestRouterDeps): Router {
  const router = Router();

  router.post(
    '/',
    requirePostgres(deps.dataSource),
    (_req: Request, res: Response, next: NextFunction): void => {
      const run = async (): Promise<void> => {
        // `INITIAL_OWNER` has a role before setup without a stored user, so this is checked here.
        if (accessOf(res).role === null) await deps.appUsers.requestAccess(userOf(res));
        res.status(204).send();
      };
      run().catch(next);
    },
  );

  return router;
}
