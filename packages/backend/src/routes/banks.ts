import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type { BankConnectionError } from '@malva/shared/contracts/bank-connections';
import type { DataSource } from '../config/config';
import type { BankDirectory } from '../banks/bank-directory';

export interface BanksRouterDeps {
  readonly dataSource: DataSource;
  readonly directory: Pick<BankDirectory, 'search'>;
}

const QuerySchema = z.object({ q: z.string().trim().min(2).max(60) });

/** `GET /api/banks?q=` — the bank directory search (name, BLZ or BIC), at most 20 hits. */
export function createBanksRouter(deps: BanksRouterDeps): Router {
  const router: Router = Router();

  router.get('/', (req: Request, res: Response, next: NextFunction): void => {
    if (deps.dataSource === 'demo') {
      const body: BankConnectionError = { error: 'demo-mode' };
      res.status(409).json(body);
      return;
    }
    const parsed: z.SafeParseReturnType<{ q: string }, { q: string }> = QuerySchema.safeParse(
      req.query,
    );
    if (!parsed.success) {
      const body: BankConnectionError = { error: 'invalid' };
      res.status(400).json(body);
      return;
    }
    try {
      res.json(deps.directory.search(parsed.data.q));
    } catch (error: unknown) {
      next(error);
    }
  });

  return router;
}
