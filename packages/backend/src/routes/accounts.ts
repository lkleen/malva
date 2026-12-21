import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { AccountRepository, AccountTypeUpdateResult } from '../repositories/account';
import { AccountIdSchema, AccountTypeUpdateSchema } from '../accounts/account-type-update';
import { respondWithValidationError } from './zod-validation';

const STATUS_BY_RESULT: Record<Exclude<AccountTypeUpdateResult, 'updated'>, number> = {
  'not-found': 404,
  conflict: 409,
};

export interface AccountsRouterDeps {
  readonly accounts: AccountRepository;
}

/** `GET /api/accounts` lists all `accounts` rows; `PUT /api/accounts/:id/type` sets one's type. */
export function createAccountsRouter(deps: AccountsRouterDeps): Router {
  const router: Router = Router();

  router.get('/', (_req: Request, res: Response, next: NextFunction): void => {
    deps.accounts
      .list()
      .then((accounts) => res.json(accounts))
      .catch(next);
  });

  /**
   * PUT /:id/type: 204 on success, 400 invalid id or body, 404 no such account, 409 its type is no
   * longer `expected`.
   */
  router.put('/:id/type', (req: Request, res: Response, next: NextFunction): void => {
    const idResult: ReturnType<typeof AccountIdSchema.safeParse> = AccountIdSchema.safeParse(
      req.params['id'],
    );
    if (!idResult.success) {
      respondWithValidationError(res, idResult.error);
      return;
    }
    const bodyResult: ReturnType<typeof AccountTypeUpdateSchema.safeParse> =
      AccountTypeUpdateSchema.safeParse(req.body);
    if (!bodyResult.success) {
      respondWithValidationError(res, bodyResult.error);
      return;
    }

    deps.accounts
      .updateType(idResult.data, bodyResult.data)
      .then((result: AccountTypeUpdateResult) => {
        if (result === 'updated') {
          res.status(204).send();
          return;
        }
        res.status(STATUS_BY_RESULT[result]).json({ error: result });
      })
      .catch(next);
  });

  return router;
}
