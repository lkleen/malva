import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { UserError } from '@malva/shared/contracts/user';
import type { DataSource } from '../config/config';

/** Answers with one of the access, user and database routes' error bodies. */
export function sendUserError(res: Response, status: number, error: UserError['error']): void {
  const body: UserError = { error };
  res.status(status).json(body);
}

/**
 * `409 demo-mode`/`local-mode` unless the server runs on `postgres`: users and the database
 * connection are fixed there.
 */
export function requirePostgres(dataSource: DataSource): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    if (dataSource === 'postgres') next();
    else sendUserError(res, 409, dataSource === 'demo' ? 'demo-mode' : 'local-mode');
  };
}
