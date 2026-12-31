import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** The username in `/api/users/<username>`, in any case, also with an absolute request URL. */
const USERNAME_IN_PATH: RegExp = /^((?:[a-z][a-z0-9+.-]*:\/\/[^/?#]*)?\/api\/users\/)[^?#]+/i;

/**
 * Keeps usernames out of the log: the request logger writes the path from `req.originalUrl`, and
 * `/api/users/:username` holds one. Routing and every access decision use `req.url`, which stays as
 * it is. Must run before the request logger.
 */
export function createHideUsernamesMiddleware(): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    req.originalUrl = req.originalUrl.replace(USERNAME_IN_PATH, '$1:username');
    next();
  };
}
