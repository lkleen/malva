import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { UserError } from '@malva/shared/contracts/user';
import { runWithUserContext } from '../db/database';
import type { FinanceDatabase, FinanceDatabaseLookup } from '../db/finance-database';

/**
 * Opens the finance database and runs the rest of the request inside `runWithUserContext`, with the
 * signed-in user (`res.locals.user`, set by `auth`), so `getDb()` in every repository returns that
 * database. `next()` is called inside the context, so every handler after this one — and everything
 * they await — sees it.
 *
 * Mount it after the role check, and only in front of routes that use the finance data: routes that
 * must work without a database (the user's own status, access requests, users, the database
 * connection) go before it. Without a database it answers `409 database-not-configured`; a database
 * whose host left `ALLOWED_DB_HOSTS` answers `400 host-not-allowed`; one with a newer Malva schema
 * answers `409 schema-too-new`.
 */
export function createFinanceDbMiddleware(
  financeDatabase: Pick<FinanceDatabase, 'acquire'>,
): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const user: unknown = res.locals['user'];
    if (typeof user !== 'string') {
      throw new Error('The finance-db middleware must run after the auth middleware');
    }
    financeDatabase
      .acquire()
      .then((lookup: FinanceDatabaseLookup): void => {
        if (lookup.status === 'configured') {
          runWithUserContext({ user, database: lookup.database.db }, next);
          return;
        }
        res.status(lookup.status === 'host-not-allowed' ? 400 : 409).json(errorOf(lookup.status));
      })
      .catch(next);
  };
}

function errorOf(status: Exclude<FinanceDatabaseLookup['status'], 'configured'>): UserError {
  switch (status) {
    case 'unconfigured':
      return { error: 'database-not-configured' };
    case 'host-not-allowed':
      return { error: 'host-not-allowed' };
    case 'schema-too-new':
      return { error: 'schema-too-new' };
  }
}
