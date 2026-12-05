import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { UserError } from '@malva/shared/contracts/user';
import { runWithUserContext } from '../db/database';
import type { UserDatabaseLookup, UserDatabases } from '../db/user-databases';

/** `/api/me` and `/api/user/*` work without a database: they are how a user sets one up. */
function runsWithoutDatabase(path: string): boolean {
  return path === '/me' || path.startsWith('/me/') || path === '/user' || path.startsWith('/user/');
}

/**
 * Runs after `auth` on the `/api` router. Resolves `res.locals.user` to their own database and
 * runs the rest of the request inside `runWithUserContext`, so `getDb()` in every repository
 * returns that user's database. `next()` is called inside the context, so every handler after this
 * one — and everything they await — sees it.
 *
 * `/api/me` and `/api/user/*` run in the user context without a database and never open one, so a
 * user can always set up or repair their settings. Data routes of a user without a database answer
 * `409 database-not-configured`; a database whose host left `ALLOWED_DB_HOSTS` answers
 * `400 host-not-allowed`; one with a newer Malva schema answers `409 schema-too-new`.
 */
export function createUserDbMiddleware(databases: Pick<UserDatabases, 'acquire'>): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user: unknown = res.locals['user'];
    if (typeof user !== 'string') {
      throw new Error('The user-db middleware must run after the auth middleware');
    }
    if (runsWithoutDatabase(req.path)) {
      runWithUserContext({ user, database: null }, next);
      return;
    }
    databases
      .acquire(user)
      .then((lookup: UserDatabaseLookup): void => {
        if (lookup.status === 'configured') {
          runWithUserContext({ user, database: lookup.database.db }, next);
          return;
        }
        res.status(lookup.status === 'host-not-allowed' ? 400 : 409).json(errorOf(lookup.status));
      })
      .catch(next);
  };
}

function errorOf(status: Exclude<UserDatabaseLookup['status'], 'configured'>): UserError {
  switch (status) {
    case 'unconfigured':
      return { error: 'database-not-configured' };
    case 'host-not-allowed':
      return { error: 'host-not-allowed' };
    case 'schema-too-new':
      return { error: 'schema-too-new' };
  }
}
