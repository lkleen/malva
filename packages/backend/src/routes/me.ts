import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Me } from '@malva/shared/contracts/user';
import type { UserDatabases } from '../db/user-databases';

export interface MeRouterDeps {
  readonly databases: Pick<UserDatabases, 'databaseStatus'>;
  /** `DATA_SOURCE` of this server, reported as is. */
  readonly dataSource: Me['dataSource'];
}

/**
 * `GET /api/me` — the identity the auth middleware asserted, whether that user has set up their
 * Hibiscus database, and the server's data source. Runs without the user's database (see
 * `middleware/user-db.ts`).
 */
export function createMeRouter(deps: MeRouterDeps): Router {
  const router: Router = Router();

  router.get('/', (_req: Request, res: Response, next: NextFunction): void => {
    const user: unknown = res.locals['user'];
    if (typeof user !== 'string') {
      throw new Error('/api/me must run after the auth middleware');
    }
    const run = async (): Promise<void> => {
      const database: Me['database'] = await deps.databases.databaseStatus(user);
      const body: Me = {
        user,
        database,
        dataSource: deps.dataSource,
      };
      res.json(body);
    };
    run().catch(next);
  });

  return router;
}
