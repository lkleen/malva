import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Me } from '@malva/shared/contracts/user';
import type { FinanceDatabase } from '../db/finance-database';
import { accessOf, userOf } from '../middleware/access';

export interface MeRouterDeps {
  readonly financeDatabase: Pick<FinanceDatabase, 'status'>;
  /** `DATA_SOURCE` of this server, reported as is. */
  readonly dataSource: Me['dataSource'];
}

/**
 * `GET /api/me` — the identity the auth middleware asserted, the user's access, whether the finance
 * database is set up, and the server's data source. For every signed-in user, also without a role.
 */
export function createMeRouter(deps: MeRouterDeps): Router {
  const router = Router();

  router.get('/', (_req: Request, res: Response, next: NextFunction): void => {
    const { role, accessRequested } = accessOf(res);
    const user: string = userOf(res);
    const run = async (): Promise<void> => {
      const database: Me['database'] = await deps.financeDatabase.status();
      const body: Me = { user, role, accessRequested, database, dataSource: deps.dataSource };
      res.json(body);
    };
    run().catch(next);
  });

  return router;
}
