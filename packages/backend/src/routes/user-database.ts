import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type {
  UserDatabaseResponse,
  UserDatabaseSettings,
  UserDatabaseTestResponse,
  UserDatabaseUpdateRequest,
  UserError,
} from '@malva/shared/contracts/user';
import { formatAllowedDbHost, isDbHostAllowed } from '../config/config';
import type { AllowedDbHost, DataSource } from '../config/config';
import type { DatabaseConnectionTarget } from '../db/connection';
import { SchemaTooNewError } from '../db/migrations/migration';
import { UserBusyError, whileReconfiguring } from '../db/user-activity';
import type { UserDatabases } from '../db/user-databases';
import type { AppUserDatabaseRecord, AppUserRepository } from '../repositories/app-user';
import { DuplicateKeyError } from '../repositories/pg-errors';
import type { CredentialCrypto } from '../db/credential-crypto';
import { respondWithValidationError } from './zod-validation';

export interface UserDatabaseRouterDeps {
  readonly databases: Pick<UserDatabases, 'invalidate'>;
  readonly appUsers: Pick<
    AppUserRepository,
    'getDatabase' | 'isDatabaseUsedByOther' | 'saveDatabase'
  >;
  /** The server key instance; encrypts the database password. */
  readonly crypto: CredentialCrypto;
  readonly allowedHosts: readonly AllowedDbHost[];
  /**
   * `testDatabaseConnection` from `db/connection.ts`; injected so specs need no database. Throws
   * `SchemaTooNewError` for a newer Malva schema (`409 schema-too-new`).
   */
  readonly test: (target: DatabaseConnectionTarget) => Promise<UserDatabaseTestResponse>;
  /** With the demo/local data the settings cannot be tested or saved (`409 demo-mode`/`local-mode`). */
  readonly dataSource: DataSource;
}

const UserDatabaseUpdateSchema = z
  .object({
    host: z.string().trim().min(1).max(255),
    port: z.number().int().min(1).max(65535),
    name: z.string().min(1).max(64),
    user: z.string().min(1).max(80),
    password: z.string().min(1).max(512).optional(),
  })
  .strict();

function sendUserError(res: Response, status: number, error: UserError['error']): void {
  const body: UserError = { error };
  res.status(status).json(body);
}

/** The target to connect to: the sent password, else the stored one; `null` when neither. */
async function resolveTarget(
  deps: UserDatabaseRouterDeps,
  username: string,
  request: UserDatabaseUpdateRequest,
): Promise<DatabaseConnectionTarget | null> {
  const settings: UserDatabaseSettings = {
    host: request.host,
    port: request.port,
    name: request.name,
    user: request.user,
  };
  if (request.password !== undefined) return { ...settings, password: request.password };
  const stored: AppUserDatabaseRecord | null = await deps.appUsers.getDatabase(username);
  if (stored === null) return null;
  return { ...settings, password: deps.crypto.decrypt(stored.password) };
}

/** The signed-in user, set by the auth middleware. */
function userOf(res: Response): string {
  const user: unknown = res.locals['user'];
  if (typeof user !== 'string') {
    throw new Error('/api/user/database must run after the auth middleware');
  }
  return user;
}

/**
 * `/api/user/database` — the signed-in user's PostgreSQL database connection. Runs without the
 * user's database (see `middleware/user-db.ts`). With demo/local data only `GET` works; testing and
 * saving answer `409 demo-mode`/`local-mode`. The host is checked against `ALLOWED_DB_HOSTS` before
 * anything connects. A database with a newer Malva schema answers `409 schema-too-new` to both.
 * The password is write-only: it is never in a response, and the test's error text has it masked.
 */
export function createUserDatabaseRouter(deps: UserDatabaseRouterDeps): Router {
  const router: Router = Router();

  /** `409 demo-mode`/`local-mode` unless the server runs on `postgres`; whether it answered. */
  function refusedByDataSource(res: Response): boolean {
    if (deps.dataSource === 'postgres') return false;
    sendUserError(res, 409, deps.dataSource === 'demo' ? 'demo-mode' : 'local-mode');
    return true;
  }

  /** Validates the body and the allowlist, and finds the password; `null` once it answered. */
  async function prepare(
    req: Request,
    res: Response,
    username: string,
  ): Promise<DatabaseConnectionTarget | null> {
    const parsed: ReturnType<typeof UserDatabaseUpdateSchema.safeParse> =
      UserDatabaseUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      respondWithValidationError(res, parsed.error);
      return null;
    }
    if (!isDbHostAllowed(deps.allowedHosts, parsed.data)) {
      sendUserError(res, 400, 'host-not-allowed');
      return null;
    }
    const target: DatabaseConnectionTarget | null = await resolveTarget(
      deps,
      username,
      parsed.data,
    );
    if (target === null) {
      // No `UserError` code fits a missing field; answered like every other validation error.
      respondWithValidationError(
        res,
        new z.ZodError([{ code: 'custom', path: ['password'], message: 'Required' }]),
      );
      return null;
    }
    return target;
  }

  /** Tests the target; `null` once it answered `409 schema-too-new`. */
  async function test(
    res: Response,
    target: DatabaseConnectionTarget,
  ): Promise<UserDatabaseTestResponse | null> {
    try {
      return await deps.test(target);
    } catch (error: unknown) {
      if (!(error instanceof SchemaTooNewError)) throw error;
      sendUserError(res, 409, 'schema-too-new');
      return null;
    }
  }

  router.get('/', (_req: Request, res: Response, next: NextFunction): void => {
    deps.appUsers
      .getDatabase(userOf(res))
      .then((record: AppUserDatabaseRecord | null): void => {
        const body: UserDatabaseResponse = {
          database: record === null ? null : { ...record.settings, passwordSet: true },
          allowedHosts: deps.allowedHosts.map(formatAllowedDbHost),
        };
        res.json(body);
      })
      .catch(next);
  });

  router.post('/test', (req: Request, res: Response, next: NextFunction): void => {
    if (refusedByDataSource(res)) return;
    const username: string = userOf(res);
    const run = async (): Promise<void> => {
      const target: DatabaseConnectionTarget | null = await prepare(req, res, username);
      if (target === null) return;
      const result: UserDatabaseTestResponse | null = await test(res, target);
      if (result !== null) res.json(result);
    };
    run().catch(next);
  });

  /**
   * Tests, then saves, as the user's exclusive reconfiguration (see `db/user-activity.ts`):
   * `409 busy` while other work of the user runs. A failing test or a database holding other
   * tables answers `400` with the test result, a newer Malva schema `409 schema-too-new`, another
   * user's database `409 database-in-use`. Saving raises `db_version`; the old pool is ended.
   */
  router.put('/', (req: Request, res: Response, next: NextFunction): void => {
    if (refusedByDataSource(res)) return;
    const username: string = userOf(res);
    const run = async (): Promise<void> => {
      const target: DatabaseConnectionTarget | null = await prepare(req, res, username);
      if (target === null) return;
      await whileReconfiguring(username, async (): Promise<void> => {
        const result: UserDatabaseTestResponse | null = await test(res, target);
        if (result === null) return;
        if (!result.ok || result.schema === 'other') {
          res.status(400).json(result);
          return;
        }
        const { password, ...settings } = target;
        if (await deps.appUsers.isDatabaseUsedByOther(username, settings)) {
          sendUserError(res, 409, 'database-in-use');
          return;
        }
        try {
          await deps.appUsers.saveDatabase({
            username,
            settings,
            password: deps.crypto.encrypt(password),
          });
        } catch (error: unknown) {
          // The unique key decides when two users save the same database at once.
          if (error instanceof DuplicateKeyError) {
            sendUserError(res, 409, 'database-in-use');
            return;
          }
          throw error;
        }
        deps.databases.invalidate(username);
        res.status(204).send();
      });
    };
    run().catch((error: unknown): void => {
      if (error instanceof UserBusyError) sendUserError(res, 409, 'busy');
      else next(error);
    });
  });

  return router;
}
