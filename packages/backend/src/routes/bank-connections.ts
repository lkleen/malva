import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Repositories } from '../repositories/repositories';

export type BankConnectionsRouterDeps = Pick<Repositories, 'bankConnections'>;

/** `GET /api/bank-connections` lists the bank connections (never their PINs). */
export function createBankConnectionsRouter(deps: BankConnectionsRouterDeps): Router {
  const router = Router();

  router.get('/', (_req: Request, res: Response, next: NextFunction): void => {
    deps.bankConnections
      .list()
      .then((connections) => res.json(connections))
      .catch(next);
  });

  return router;
}
