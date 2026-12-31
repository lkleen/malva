import { Router } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import type {
  BankAccountLinkRequest,
  BankAccountLinksRequest,
  BankConnection,
  BankConnectionError,
  BankConnectionErrorCode,
  BankConnectionPinRequest,
  BankConnectionSetupCompleteRequest,
  BankConnectionSetupStartRequest,
  BankConnectionSettings,
  BankConnectionSettingsRequest,
  SyncNowRequest,
  SyncRun,
  TanAnswerRequest,
  TanMethodChoiceRequest,
} from '@malva/shared/contracts/bank-connections';
import { BankConnectionServiceError } from '../bank-connections/bank-connection-error';
import type { ConnectionService, ConnectionTarget } from '../bank-connections/connection-service';
import type { SetupService } from '../bank-connections/setup-service';
import type { SyncService } from '../bank-connections/sync-service';
import type { DataSource } from '../config/config';
import { currentUser } from '../db/database';
import { FintsError } from '../fints/fints-session';
import { requireRole } from '../middleware/access';
import type { Repositories } from '../repositories/repositories';

export interface BankConnectionsRouterDeps {
  readonly dataSource: DataSource;
  readonly bankConnections: Pick<Repositories['bankConnections'], 'list' | 'get'>;
  readonly syncRuns: Pick<Repositories['syncRuns'], 'listRecent'>;
  readonly setup: Pick<
    SetupService,
    'start' | 'state' | 'chooseTanMethod' | 'answerTan' | 'complete' | 'cancel'
  >;
  readonly connections: Pick<
    ConnectionService,
    | 'tanMethods'
    | 'accountProposals'
    | 'updateSettings'
    | 'setPin'
    | 'forgetPin'
    | 'updateLinks'
    | 'remove'
  >;
  readonly sync: Pick<SyncService, 'syncNow' | 'state' | 'answerTan'>;
}

/** How many runs `GET /:id/runs` lists. */
export const RECENT_RUNS_LIMIT = 20;

const STATUS_OF: Readonly<Record<BankConnectionErrorCode, number>> = {
  'not-found': 404,
  'no-setup': 404,
  conflict: 409,
  busy: 409,
  'wrong-step': 409,
  'no-challenge': 409,
  'demo-mode': 409,
  'pin-required': 400,
  invalid: 400,
  'pin-rejected': 422,
  'login-rejected': 422,
  'bank-refused': 422,
  'unsupported-tan-method': 422,
  'tan-expired': 422,
  'bank-unreachable': 502,
  'unreadable-answer': 502,
  internal: 500,
  'fints-unavailable': 503,
};

const INTERVALS = ['off', '6h', 'daily', 'weekly'] as const;
const ACCOUNT_TYPES = [
  'checking',
  'savings',
  'credit_card',
  'securities',
  'loan',
  'other',
] as const;

const SetupStartSchema: z.ZodType<BankConnectionSetupStartRequest> = z
  .object({
    bank_code: z.string().regex(/^[0-9]{8}$/),
    bank_name: z.string().trim().min(1).max(200),
    server_url: z
      .string()
      .max(500)
      .url()
      .refine((url: string): boolean => url.startsWith('https://')),
    login_name: z.string().trim().min(1).max(100),
    customer_id: z.string().trim().min(1).max(100).nullable(),
    pin: z.string().min(1).max(100),
  })
  .strict();

const TanMethodChoiceSchema: z.ZodType<TanMethodChoiceRequest> = z
  .object({
    tan_method: z.string().min(1).max(20),
    tan_medium: z.string().min(1).max(100).nullable(),
  })
  .strict();

const TanAnswerSchema: z.ZodType<TanAnswerRequest> = z
  .object({ tan: z.string().trim().min(1).max(100).optional() })
  .strict();

const LinkSchema: z.ZodType<BankAccountLinkRequest> = z
  .object({
    key: z.string().min(1).max(100),
    target: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('existing'), account_id: z.number().int().positive() }).strict(),
      z
        .object({
          kind: z.literal('new'),
          label: z.string().trim().min(1).max(200).nullable(),
          type: z.enum(ACCOUNT_TYPES).nullable(),
        })
        .strict(),
      z.object({ kind: z.literal('skip') }).strict(),
    ]),
  })
  .strict();

const LinksSchema: z.ZodType<BankAccountLinksRequest> = z
  .object({ links: z.array(LinkSchema).max(200) })
  .strict();

const SetupCompleteSchema: z.ZodType<BankConnectionSetupCompleteRequest> = z
  .object({
    links: z.array(LinkSchema).max(200),
    sync_interval: z.enum(INTERVALS),
    store_pin: z.boolean(),
    first_sync: z.enum(['all', 'since-last-transaction']),
  })
  .strict();

const SettingsSchema: z.ZodType<BankConnectionSettings> = z
  .object({
    sync_interval: z.enum(INTERVALS),
    tan_method: z.string().min(1).max(20),
    tan_medium: z.string().min(1).max(100).nullable(),
  })
  .strict();

const SettingsRequestSchema: z.ZodType<BankConnectionSettingsRequest> = z
  .object({ expected: SettingsSchema, next: SettingsSchema })
  .strict();

const PinSchema: z.ZodType<BankConnectionPinRequest> = z
  .object({ pin: z.string().min(1).max(100) })
  .strict();

const SyncNowSchema: z.ZodType<SyncNowRequest> = z
  .object({ pin: z.string().min(1).max(100).optional() })
  .strict();

const IdSchema: z.ZodType<number, z.ZodTypeDef, string> = z
  .string()
  .regex(/^[0-9]{1,9}$/)
  .transform(Number)
  .pipe(z.number().int().positive());

function errorBody(code: BankConnectionErrorCode): BankConnectionError {
  return { error: code };
}

/** The code of one of the bank-connection routes' known errors, else `null` (a `500`). */
function codeOf(error: unknown): BankConnectionErrorCode | null {
  if (error instanceof BankConnectionServiceError) return error.code;
  if (error instanceof FintsError) return error.code;
  return null;
}

/** Handles `{ error }` bodies; a body is never echoed back, so a PIN or TAN cannot leak. */
function sendError(res: Response, code: BankConnectionErrorCode): void {
  res.status(STATUS_OF[code]).json(errorBody(code));
}

/** Parses `value` or throws `invalid`; the zod issues are dropped, they may quote the PIN. */
function parse<T, Input = T>(schema: z.ZodType<T, z.ZodTypeDef, Input>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new BankConnectionServiceError('invalid', 'The request is not valid');
  return result.data;
}

/**
 * `/api/bank-connections` — the FinTS setup wizard, the connections, their settings and "Sync
 * now". Read-only towards the bank: nothing here sends an order. Request bodies hold the PIN and
 * TANs and are never logged; a body that fails validation answers `{ error: 'invalid' }` without
 * echoing it. Every route names its minimum role: viewers see connections and runs, editors sync,
 * everything else is for owners. Every route but the list refuses the demo data (the services throw `demo-mode`).
 */
export function createBankConnectionsRouter(deps: BankConnectionsRouterDeps): Router {
  const router = Router();

  /** Runs `handler`; a known service error answers its status, anything else goes to `next`. */
  function route(handler: (req: Request, res: Response) => Promise<void> | void): RequestHandler {
    return (req: Request, res: Response, next: NextFunction): void => {
      Promise.resolve()
        .then((): Promise<void> | void => handler(req, res))
        .catch((error: unknown): void => {
          const code: BankConnectionErrorCode | null = codeOf(error);
          if (code === null) next(error);
          else sendError(res, code);
        });
    };
  }

  function target(req: Request): ConnectionTarget {
    return { connectionId: parse(IdSchema, req.params['id']) };
  }

  router.get(
    '/',
    requireRole('viewer'),
    route(async (_req: Request, res: Response): Promise<void> => {
      res.json(await deps.bankConnections.list());
    }),
  );

  // --- Setup (before `/:id`, so `setup` is not taken for an id) ---

  router.post(
    '/setup',
    requireRole('owner'),
    route((req: Request, res: Response): void => {
      res.json(deps.setup.start(currentUser(), parse(SetupStartSchema, req.body)));
    }),
  );
  router.get(
    '/setup',
    requireRole('owner'),
    route((_req: Request, res: Response): void => {
      res.json(deps.setup.state(currentUser()));
    }),
  );
  router.post(
    '/setup/tan-method',
    requireRole('owner'),
    route((req: Request, res: Response): void => {
      res.json(deps.setup.chooseTanMethod(currentUser(), parse(TanMethodChoiceSchema, req.body)));
    }),
  );
  router.post(
    '/setup/tan',
    requireRole('owner'),
    route((req: Request, res: Response): void => {
      res.json(deps.setup.answerTan(currentUser(), parse(TanAnswerSchema, req.body)));
    }),
  );
  router.post(
    '/setup/complete',
    requireRole('owner'),
    route(async (req: Request, res: Response): Promise<void> => {
      res
        .status(201)
        .json(await deps.setup.complete(currentUser(), parse(SetupCompleteSchema, req.body)));
    }),
  );
  router.delete(
    '/setup',
    requireRole('owner'),
    route((_req: Request, res: Response): void => {
      deps.setup.cancel(currentUser());
      res.status(204).end();
    }),
  );

  // --- One connection ---

  router.get(
    '/:id/tan-methods',
    requireRole('owner'),
    route(async (req: Request, res: Response): Promise<void> => {
      res.json(await deps.connections.tanMethods(target(req)));
    }),
  );
  router.put(
    '/:id/settings',
    requireRole('owner'),
    route(async (req: Request, res: Response): Promise<void> => {
      const connectionTarget = target(req);
      const request: BankConnectionSettingsRequest = parse(SettingsRequestSchema, req.body);
      const connection: BankConnection = await deps.connections.updateSettings(
        connectionTarget,
        request,
      );
      res.json(connection);
    }),
  );
  router.put(
    '/:id/pin',
    requireRole('owner'),
    route(async (req: Request, res: Response): Promise<void> => {
      const connectionTarget = target(req);
      await deps.connections.setPin(connectionTarget, parse(PinSchema, req.body));
      res.status(204).end();
    }),
  );
  router.delete(
    '/:id/pin',
    requireRole('owner'),
    route(async (req: Request, res: Response): Promise<void> => {
      await deps.connections.forgetPin(target(req));
      res.status(204).end();
    }),
  );
  router.get(
    '/:id/accounts',
    requireRole('owner'),
    route(async (req: Request, res: Response): Promise<void> => {
      res.json(await deps.connections.accountProposals(target(req)));
    }),
  );
  router.put(
    '/:id/accounts',
    requireRole('owner'),
    route(async (req: Request, res: Response): Promise<void> => {
      const connectionTarget = target(req);
      await deps.connections.updateLinks(connectionTarget, parse(LinksSchema, req.body));
      res.status(204).end();
    }),
  );
  router.post(
    '/:id/sync',
    requireRole('editor'),
    route(async (req: Request, res: Response): Promise<void> => {
      const connectionTarget = target(req);
      const request: SyncNowRequest = parse(SyncNowSchema, req.body);
      const started = await deps.sync.syncNow({
        ...connectionTarget,
        trigger: 'manual',
        ...(request.pin === undefined ? {} : { pin: request.pin }),
      });
      res.status(202).json(started);
    }),
  );
  router.get(
    '/:id/sync',
    requireRole('editor'),
    route(async (req: Request, res: Response): Promise<void> => {
      res.json(await deps.sync.state(target(req)));
    }),
  );
  router.post(
    '/:id/sync/tan',
    requireRole('editor'),
    route(async (req: Request, res: Response): Promise<void> => {
      const connectionTarget = target(req);
      res.json(await deps.sync.answerTan(connectionTarget, parse(TanAnswerSchema, req.body)));
    }),
  );
  router.get(
    '/:id/runs',
    requireRole('viewer'),
    route(async (req: Request, res: Response): Promise<void> => {
      const connectionTarget = target(req);
      if (deps.dataSource === 'demo') {
        throw new BankConnectionServiceError('demo-mode', 'The demo data has no bank connections');
      }
      if ((await deps.bankConnections.get(connectionTarget.connectionId)) === null) {
        throw new BankConnectionServiceError('not-found', 'No such bank connection');
      }
      const runs: SyncRun[] = await deps.syncRuns.listRecent(
        connectionTarget.connectionId,
        RECENT_RUNS_LIMIT,
      );
      res.json(runs);
    }),
  );
  router.delete(
    '/:id',
    requireRole('owner'),
    route(async (req: Request, res: Response): Promise<void> => {
      await deps.connections.remove(target(req));
      res.status(204).end();
    }),
  );

  return router;
}
