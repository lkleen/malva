import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type {
  DatabaseConnectionResponse,
  DatabaseConnectionSettings,
  DatabaseConnectionTestResponse,
  DatabaseConnectionUpdateRequest,
  UserError,
} from '@malva/shared/contracts/user';
import { formatAllowedDbHost, isDbHostAllowed } from '../config/config';
import type { AllowedDbHost, DataSource } from '../config/config';
import type { DatabaseConnectionTarget } from '../db/connection';
import { SchemaTooNewError } from '../db/migrations/migration';
import { BusyError, whileReconfiguring } from '../db/activity';
import type { FinanceDatabase } from '../db/finance-database';
import { accessErrorOf, userOf } from '../middleware/access';
import type { AccessResolver } from '../middleware/access';
import type {
  DatabaseConnectionRecord,
  DatabaseConnectionRepository,
} from '../repositories/database-connection';
import type { CredentialCrypto } from '../db/credential-crypto';
import { requirePostgres, sendUserError } from './user-error';
import { respondWithValidationError } from './zod-validation';

export interface DatabaseRouterDeps {
  readonly financeDatabase: Pick<FinanceDatabase, 'invalidate'>;
  readonly databaseConnection: DatabaseConnectionRepository;
  /** Checks the role once more right before saving. */
  readonly resolveAccess: AccessResolver;
  /** The server key instance; encrypts the database password. */
  readonly crypto: CredentialCrypto;
  readonly allowedHosts: readonly AllowedDbHost[];
  /**
   * `testDatabaseConnection` from `db/connection.ts`; injected so specs need no database. Throws
   * `SchemaTooNewError` for a newer Malva schema (`409 schema-too-new`).
   */
  readonly test: (target: DatabaseConnectionTarget) => Promise<DatabaseConnectionTestResponse>;
  /** With the demo/local data the settings cannot be tested or saved (`409 demo-mode`/`local-mode`). */
  readonly dataSource: DataSource;
}

const DatabaseUpdateSchema = z
  .object({
    host: z.string().trim().min(1).max(255),
    port: z.number().int().min(1).max(65535),
    name: z.string().min(1).max(64),
    user: z.string().min(1).max(80),
    password: z.string().min(1).max(512).optional(),
  })
  .strict();

/** The target to connect to: the sent password, else the stored one; `null` when neither. */
async function resolveTarget(
  deps: DatabaseRouterDeps,
  request: DatabaseConnectionUpdateRequest,
): Promise<DatabaseConnectionTarget | null> {
  const settings: DatabaseConnectionSettings = {
    host: request.host,
    port: request.port,
    name: request.name,
    user: request.user,
  };
  if (request.password !== undefined) return { ...settings, password: request.password };
  const stored: DatabaseConnectionRecord | null = await deps.databaseConnection.get();
  if (stored === null) return null;
  return { ...settings, password: deps.crypto.decrypt(stored.password) };
}

/**
 * `/api/database` — the PostgreSQL database connection of the installation, for owners only (mounted
 * behind `requireRole('owner')`, before the finance database is opened). With demo/local data only
 * `GET` works; testing and saving answer `409 demo-mode`/`local-mode`. The host is checked against
 * `ALLOWED_DB_HOSTS` before anything connects. A database with a newer Malva schema answers
 * `409 schema-too-new` to both. The password is write-only: it is never in a response, and the
 * test's error text has it masked.
 */
export function createDatabaseRouter(deps: DatabaseRouterDeps): Router {
  const router = Router();

  /** Validates the body and the allowlist, and finds the password; `null` once it answered. */
  async function prepare(req: Request, res: Response): Promise<DatabaseConnectionTarget | null> {
    const parsed = DatabaseUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      respondWithValidationError(res, parsed.error);
      return null;
    }
    if (!isDbHostAllowed(deps.allowedHosts, parsed.data)) {
      sendUserError(res, 400, 'host-not-allowed');
      return null;
    }
    const target: DatabaseConnectionTarget | null = await resolveTarget(deps, parsed.data);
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
  ): Promise<DatabaseConnectionTestResponse | null> {
    try {
      return await deps.test(target);
    } catch (error: unknown) {
      if (!(error instanceof SchemaTooNewError)) throw error;
      sendUserError(res, 409, 'schema-too-new');
      return null;
    }
  }

  router.get('/', (_req: Request, res: Response, next: NextFunction): void => {
    deps.databaseConnection
      .get()
      .then((record: DatabaseConnectionRecord | null): void => {
        const body: DatabaseConnectionResponse = {
          database: record === null ? null : { ...record.settings, passwordSet: true },
          allowedHosts: deps.allowedHosts.map(formatAllowedDbHost),
        };
        res.json(body);
      })
      .catch(next);
  });

  router.post(
    '/test',
    requirePostgres(deps.dataSource),
    (req: Request, res: Response, next: NextFunction): void => {
      const run = async (): Promise<void> => {
        const target: DatabaseConnectionTarget | null = await prepare(req, res);
        if (target === null) return;
        const result: DatabaseConnectionTestResponse | null = await test(res, target);
        if (result !== null) res.json(result);
      };
      run().catch(next);
    },
  );

  /** Tests, then saves; runs as the exclusive reconfiguration, so no other save can interleave. */
  async function save(req: Request, res: Response): Promise<void> {
    const target: DatabaseConnectionTarget | null = await prepare(req, res);
    if (target === null) return;
    const result: DatabaseConnectionTestResponse | null = await test(res, target);
    if (result === null) return;
    if (!result.ok || result.schema === 'other') {
      res.status(400).json(result);
      return;
    }
    // The role was checked before this request got its turn: meanwhile the setup may have been
    // completed, which ends `INITIAL_OWNER`'s special role, or the user's role was taken away.
    const user: string = userOf(res);
    const refused: UserError['error'] | null = accessErrorOf(
      (await deps.resolveAccess(user)).role,
      'owner',
    );
    if (refused !== null) {
      sendUserError(res, 403, refused);
      return;
    }
    const { password, ...settings } = target;
    await deps.databaseConnection.save({
      settings,
      password: deps.crypto.encrypt(password),
      savedBy: user,
    });
    deps.financeDatabase.invalidate();
    res.status(204).send();
  }

  /**
   * Tests, then saves, as the installation's exclusive reconfiguration (see `db/activity.ts`):
   * `409 busy` while a sync, an import or another save runs. A failing test or a database holding
   * other tables answers `400` with the test result, a newer Malva schema `409 schema-too-new`.
   * The first save makes the user an owner. Saving raises the version; the old pool is ended.
   */
  router.put(
    '/',
    requirePostgres(deps.dataSource),
    (req: Request, res: Response, next: NextFunction): void => {
      whileReconfiguring((): Promise<void> => save(req, res)).catch((error: unknown): void => {
        if (error instanceof BusyError) sendUserError(res, 409, 'busy');
        else next(error);
      });
    },
  );

  return router;
}
