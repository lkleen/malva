import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type {
  StatementFile,
  StatementImportError,
  StatementImportRequest,
  StatementImportResult,
  StatementPreviewResponse,
} from '@malva/shared/contracts/statements';
import { UserBusyError } from '../db/user-activity';
import { StatementError } from '../statements/statement';
import type { StatementService } from '../statements/statement-service';
import { respondWithValidationError } from './zod-validation';

export interface StatementRouterDeps {
  readonly statements: Pick<StatementService, 'preview' | 'importFiles'>;
}

const StatementFileSchema: z.ZodType<StatementFile> = z
  .object({
    name: z.string().min(1).max(255),
    xml: z.string().min(1),
  })
  .strict();

const StatementImportRequestSchema: z.ZodType<StatementImportRequest> = z
  .object({
    files: z.array(StatementFileSchema).min(1).max(20),
  })
  .strict();

const STATUS_OF: Readonly<Record<StatementImportError['error'], number>> = {
  'invalid-xml': 400,
  'unsupported-format': 400,
  'invalid-statement': 400,
  'ambiguous-account': 409,
  'demo-mode': 409,
  busy: 409,
};

function sendStatementError(res: Response, body: StatementImportError): void {
  res.status(STATUS_OF[body.error]).json(body);
}

/** The body of one of the statement import's known errors; `null` for anything else (a `500`). */
function statementErrorOf(error: unknown): StatementImportError | null {
  if (error instanceof UserBusyError) return { error: 'busy' };
  if (error instanceof StatementError) {
    if (error.file === null) return { error: error.code };
    const withFile: StatementImportError = { error: error.code, file: error.file };
    if (STATUS_OF[error.code] === 400) return { ...withFile, message: error.message };
    return withFile;
  }
  return null;
}

/**
 * `/api/import/camt` — importing CAMT bank statements into the user's database. Runs on the
 * user's database (through the user-db middleware). Status codes and bodies per
 * `contracts/statements.d.ts`.
 */
export function createStatementRouter(deps: StatementRouterDeps): Router {
  const router: Router = Router();

  /** Validates the body as a `StatementImportRequest`; `null` once it answered `400`. */
  function parseRequest(req: Request, res: Response): StatementImportRequest | null {
    const parsed: z.SafeParseReturnType<StatementImportRequest, StatementImportRequest> =
      StatementImportRequestSchema.safeParse(req.body);
    if (parsed.success) return parsed.data;
    respondWithValidationError(res, parsed.error);
    return null;
  }

  function fail(error: unknown, res: Response, next: NextFunction): void {
    const body: StatementImportError | null = statementErrorOf(error);
    if (body === null) next(error);
    else sendStatementError(res, body);
  }

  router.post('/preview', (req: Request, res: Response, next: NextFunction): void => {
    const request: StatementImportRequest | null = parseRequest(req, res);
    if (request === null) return;
    deps.statements
      .preview(request.files)
      .then((result: StatementPreviewResponse): void => {
        res.json(result);
      })
      .catch((error: unknown): void => fail(error, res, next));
  });

  router.post('/', (req: Request, res: Response, next: NextFunction): void => {
    const request: StatementImportRequest | null = parseRequest(req, res);
    if (request === null) return;
    deps.statements
      .importFiles(request.files)
      .then((result: StatementImportResult): void => {
        res.json(result);
      })
      .catch((error: unknown): void => fail(error, res, next));
  });

  return router;
}
