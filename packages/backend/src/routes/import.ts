import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type {
  HibiscusImportResult,
  HibiscusSource,
  HibiscusTestResponse,
  ImportError,
  ImportStatus,
} from '@malva/shared/contracts/import';
import { UserBusyError } from '../db/user-activity';
import { HibiscusSourceError, maskPassword } from '../import/hibiscus-reader';
import { ImportRefusedError } from '../import/import-service';
import type { ImportService } from '../import/import-service';
import { respondWithValidationError } from './zod-validation';

export interface ImportRouterDeps {
  readonly imports: Pick<ImportService, 'status' | 'test' | 'importHibiscus'>;
}

const HibiscusSourceSchema: z.ZodType<HibiscusSource> = z
  .object({
    host: z.string().trim().min(1).max(255),
    port: z.number().int().min(1).max(65535),
    name: z.string().min(1).max(64),
    user: z.string().min(1).max(80),
    password: z.string().min(1).max(512),
  })
  .strict();

const STATUS_OF: Readonly<Record<ImportError['error'], number>> = {
  'not-empty': 409,
  'demo-mode': 409,
  busy: 409,
  'host-not-allowed': 400,
  'source-failed': 400,
};

function sendImportError(res: Response, body: ImportError): void {
  res.status(STATUS_OF[body.error]).json(body);
}

/** The body of one of the import's known errors; `null` for anything else (a `500`). */
function importErrorOf(error: unknown, source: HibiscusSource): ImportError | null {
  if (error instanceof ImportRefusedError) return { error: error.code };
  if (error instanceof UserBusyError) return { error: 'busy' };
  if (error instanceof HibiscusSourceError) {
    return { error: 'source-failed', message: maskPassword(error.message, source.password) };
  }
  return null;
}

/**
 * `/api/import` — importing a Hibiscus database into the user's (empty) Malva database. Runs on
 * the user's database (through the user-db middleware). Status codes and bodies per
 * `contracts/import.d.ts`; the password is never echoed.
 */
export function createImportRouter(deps: ImportRouterDeps): Router {
  const router: Router = Router();

  /** Validates the body as a `HibiscusSource`; `null` once it answered `400`. */
  function parseSource(req: Request, res: Response): HibiscusSource | null {
    const parsed: z.SafeParseReturnType<HibiscusSource, HibiscusSource> =
      HibiscusSourceSchema.safeParse(req.body);
    if (parsed.success) return parsed.data;
    respondWithValidationError(res, parsed.error);
    return null;
  }

  router.get('/status', (_req: Request, res: Response, next: NextFunction): void => {
    deps.imports
      .status()
      .then((status: ImportStatus): void => {
        res.json(status);
      })
      .catch(next);
  });

  router.post('/hibiscus/test', (req: Request, res: Response, next: NextFunction): void => {
    const source: HibiscusSource | null = parseSource(req, res);
    if (source === null) return;
    deps.imports
      .test(source)
      .then((result: HibiscusTestResponse): void => {
        res.json(result);
      })
      .catch((error: unknown): void => {
        const body: ImportError | null = importErrorOf(error, source);
        if (body === null) next(error);
        else sendImportError(res, body);
      });
  });

  router.post('/hibiscus', (req: Request, res: Response, next: NextFunction): void => {
    const source: HibiscusSource | null = parseSource(req, res);
    if (source === null) return;
    deps.imports
      .importHibiscus(source)
      .then((result: HibiscusImportResult): void => {
        res.json(result);
      })
      .catch((error: unknown): void => {
        const body: ImportError | null = importErrorOf(error, source);
        if (body === null) next(error);
        else sendImportError(res, body);
      });
  });

  return router;
}
