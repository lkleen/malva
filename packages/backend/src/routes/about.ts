import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { AboutProvider } from '../about/build-info';

/** `GET /api/about` — which Malva is running. */
export function createAboutRouter(about: AboutProvider): Router {
  const router: Router = Router();

  router.get('/', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.json(await about());
    } catch (error: unknown) {
      next(error);
    }
  });

  return router;
}
