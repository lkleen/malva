import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  DEFAULT_DATE_PRESETS,
  DATE_PRESETS_SETTING_KEY,
  DatePresetListSchema,
} from '../settings/date-presets';
import {
  DEFAULT_TABLE_DENSITIES,
  TABLE_DENSITIES_SETTING_KEY,
  TableDensitiesSchema,
} from '../settings/table-density';
import type { SettingRepository } from '../repositories/setting';
import { respondWithValidationError } from './zod-validation';

export interface SettingsRouterDeps {
  readonly settings: SettingRepository;
}

export function createSettingsRouter(deps: SettingsRouterDeps): Router {
  const router: Router = Router();

  /**
   * GET /date-presets: retrieve the user's date presets, or the defaults if not yet customized.
   * A stored value is re-validated against the schema; a corrupt row throws a 500.
   */
  router.get('/date-presets', (_req: Request, res: Response, next: NextFunction): void => {
    deps.settings
      .get(DATE_PRESETS_SETTING_KEY)
      .then((value: unknown | undefined) => {
        const presets: unknown = value === undefined ? DEFAULT_DATE_PRESETS : value;
        // Re-validate the stored value. A corrupt row is a fatal error, not a fallback.
        const parseResult: ReturnType<typeof DatePresetListSchema.safeParse> =
          DatePresetListSchema.safeParse(presets);
        if (!parseResult.success) {
          next(new Error(`Stored date presets are invalid: ${parseResult.error.message}`));
          return;
        }
        res.json(parseResult.data);
      })
      .catch(next);
  });

  /**
   * PUT /date-presets: save the user's date presets. Validates the whole list, then saves atomically.
   */
  router.put('/date-presets', (req: Request, res: Response, next: NextFunction): void => {
    const parseResult: ReturnType<typeof DatePresetListSchema.safeParse> =
      DatePresetListSchema.safeParse(req.body);
    if (!parseResult.success) {
      respondWithValidationError(res, parseResult.error);
      return;
    }

    deps.settings
      .put({
        key: DATE_PRESETS_SETTING_KEY,
        value: parseResult.data,
      })
      .then(() => res.status(204).send())
      .catch(next);
  });

  /**
   * DELETE /date-presets: restore the default presets for this user.
   */
  router.delete('/date-presets', (_req: Request, res: Response, next: NextFunction): void => {
    deps.settings
      .delete(DATE_PRESETS_SETTING_KEY)
      .then(() => res.status(204).send())
      .catch(next);
  });

  /**
   * GET /table-densities: retrieve the user's density per table view, or the defaults if none chosen.
   * A stored value is re-validated against the schema; a corrupt row throws a 500.
   */
  router.get('/table-densities', (_req: Request, res: Response, next: NextFunction): void => {
    deps.settings
      .get(TABLE_DENSITIES_SETTING_KEY)
      .then((value: unknown | undefined) => {
        const densities: unknown = value === undefined ? DEFAULT_TABLE_DENSITIES : value;
        const parseResult: ReturnType<typeof TableDensitiesSchema.safeParse> =
          TableDensitiesSchema.safeParse(densities);
        if (!parseResult.success) {
          next(new Error(`Stored table densities are invalid: ${parseResult.error.message}`));
          return;
        }
        res.json(parseResult.data);
      })
      .catch(next);
  });

  /**
   * PUT /table-densities: save the user's density per table view. Validates the whole map, then saves.
   */
  router.put('/table-densities', (req: Request, res: Response, next: NextFunction): void => {
    const parseResult: ReturnType<typeof TableDensitiesSchema.safeParse> =
      TableDensitiesSchema.safeParse(req.body);
    if (!parseResult.success) {
      respondWithValidationError(res, parseResult.error);
      return;
    }

    deps.settings
      .put({
        key: TABLE_DENSITIES_SETTING_KEY,
        value: parseResult.data,
      })
      .then(() => res.status(204).send())
      .catch(next);
  });

  return router;
}
