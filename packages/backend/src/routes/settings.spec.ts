import type { AddressInfo } from 'node:net';
import type { Mock } from 'vitest';
import express, { Express } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatePresetList } from '@malva/shared/contracts/user-settings';
import { DEFAULT_DATE_PRESETS } from '../settings/date-presets';
import { DEFAULT_TABLE_DENSITIES } from '../settings/table-density';
import { createSettingsRouter } from './settings';

import type { SettingRepository } from '../repositories/setting';

const getUserSetting: Mock<SettingRepository['get']> = vi.fn<SettingRepository['get']>();
const putUserSetting: Mock<SettingRepository['put']> = vi.fn<SettingRepository['put']>();
const deleteUserSetting: Mock<SettingRepository['delete']> = vi.fn<SettingRepository['delete']>();
const settings: SettingRepository = {
  get: getUserSetting,
  put: putUserSetting,
  delete: deleteUserSetting,
};

interface FetchResponse {
  status: number;
  body: unknown;
}

interface FetchSettingsParams {
  path: string;
  method: string;
  body?: unknown;
  user?: string;
}

let app: Express;
let server: ReturnType<typeof app.listen>;
let baseUrl: string;

async function fetchSettings(params: FetchSettingsParams): Promise<FetchResponse> {
  const { path, method, body, user = 'alice' } = params;
  const headers: Record<string, string> = {
    'x-test-user': user,
    'content-type': 'application/json',
  };

  const response: Response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  let responseBody: unknown;
  const contentType: string | null = response.headers.get('content-type');
  if (contentType?.includes('application/json')) {
    responseBody = await response.json();
  } else {
    responseBody = null;
  }

  return {
    status: response.status,
    body: responseBody,
  };
}

describe('settings router', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  beforeAll(
    () =>
      new Promise<void>((resolve) => {
        // Create Express app once for all tests
        app = express();
        // Same JSON options as server.ts.
        app.use(express.json({ strict: false }));

        // Auth middleware that sets user from x-test-user header
        app.use((_req, res, next) => {
          res.locals['user'] = (_req.headers['x-test-user'] as string) ?? 'alice';
          next();
        });

        app.use('/settings', createSettingsRouter({ settings }));

        /* eslint-disable @typescript-eslint/no-unused-vars,@typescript-eslint/max-params */
        const errorHandler = (
          err: Error,
          _req: express.Request,
          res: express.Response,
          _next: express.NextFunction,
        ): void => {
          res.status(500).json({ error: err.message });
        };
        /* eslint-enable @typescript-eslint/no-unused-vars,@typescript-eslint/max-params */
        app.use(errorHandler);

        // Start server on port 0 (random available port)
        server = app.listen(0, () => {
          const addr: AddressInfo | string | null = server.address();
          if (addr && typeof addr === 'object' && 'port' in addr) {
            baseUrl = `http://127.0.0.1:${addr.port}`;
          }
          resolve();
        });
      }),
  );

  afterAll(() => {
    return new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  });

  describe('GET /settings/date-presets', () => {
    it('returns DEFAULT_DATE_PRESETS when no stored row exists', async () => {
      vi.mocked(getUserSetting).mockResolvedValueOnce(undefined);

      const response: FetchResponse = await fetchSettings({
        path: '/settings/date-presets',
        method: 'GET',
      });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(DEFAULT_DATE_PRESETS);
      expect(getUserSetting).toHaveBeenCalledWith('date-presets');
      expect(getUserSetting).toHaveBeenCalledTimes(1);
    });

    it('returns the stored valid date preset list', async () => {
      const storedPresets: DatePresetList = [
        {
          id: 'custom-1',
          kind: 'fixed',
          name: 'Last Quarter',
          from: '2026-01-01',
          to: '2026-03-31',
        },
      ];
      vi.mocked(getUserSetting).mockResolvedValueOnce(storedPresets);

      const response: FetchResponse = await fetchSettings({
        path: '/settings/date-presets',
        method: 'GET',
      });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(storedPresets);
      expect(getUserSetting).toHaveBeenCalledWith('date-presets');
    });

    it('returns 500 when stored value is corrupt (fails schema validation)', async () => {
      vi.mocked(getUserSetting).mockResolvedValueOnce([{ id: 'x' }]);

      const response: FetchResponse = await fetchSettings({
        path: '/settings/date-presets',
        method: 'GET',
      });

      expect(response.status).toBe(500);
      expect(typeof response.body).toBe('object');
      expect(response.body).not.toBeNull();
    });

    it('leaves getUserSetting to the requesting user’s own database (no user argument)', async () => {
      vi.mocked(getUserSetting).mockResolvedValueOnce(undefined);

      await fetchSettings({
        path: '/settings/date-presets',
        method: 'GET',
        body: undefined,
        user: 'bob',
      });

      expect(getUserSetting).toHaveBeenCalledWith('date-presets');
    });
  });

  describe('PUT /settings/date-presets', () => {
    it('saves a valid list with one relative and one fixed preset', async () => {
      const presets: DatePresetList = [
        {
          id: 'current-month',
          kind: 'relative',
          unit: 'month',
          offset: 0,
          count: 1,
          name: null,
        },
        {
          id: 'last-year',
          kind: 'fixed',
          name: 'Last Year',
          from: '2025-01-01',
          to: '2025-12-31',
        },
      ];
      vi.mocked(putUserSetting).mockResolvedValueOnce(undefined);

      const response: FetchResponse = await fetchSettings({
        path: '/settings/date-presets',
        method: 'PUT',
        body: presets,
      });

      expect(response.status).toBe(204);
      expect(putUserSetting).toHaveBeenCalledWith({
        key: 'date-presets',
        value: presets,
      });
      expect(putUserSetting).toHaveBeenCalledTimes(1);
    });

    it('rejects impossible date (2026-02-30)', async () => {
      const presets: unknown = [
        {
          id: 'invalid-date',
          kind: 'fixed',
          name: 'Invalid',
          from: '2026-02-30',
          to: '2026-03-31',
        },
      ];

      const response: FetchResponse = await fetchSettings({
        path: '/settings/date-presets',
        method: 'PUT',
        body: presets,
      });

      expect(response.status).toBe(400);
      expect(putUserSetting).not.toHaveBeenCalled();
    });

    it('rejects when from is after to', async () => {
      const presets: unknown = [
        {
          id: 'backwards',
          kind: 'fixed',
          name: 'Backwards',
          from: '2026-12-31',
          to: '2026-01-01',
        },
      ];

      const response: FetchResponse = await fetchSettings({
        path: '/settings/date-presets',
        method: 'PUT',
        body: presets,
      });

      expect(response.status).toBe(400);
      expect(putUserSetting).not.toHaveBeenCalled();
    });

    it('rejects duplicate ids', async () => {
      const presets: unknown = [
        {
          id: 'same-id',
          kind: 'relative',
          unit: 'month',
          offset: 0,
          count: 1,
          name: null,
        },
        {
          id: 'same-id',
          kind: 'relative',
          unit: 'year',
          offset: 0,
          count: 1,
          name: null,
        },
      ];

      const response: FetchResponse = await fetchSettings({
        path: '/settings/date-presets',
        method: 'PUT',
        body: presets,
      });

      expect(response.status).toBe(400);
      expect(putUserSetting).not.toHaveBeenCalled();
    });

    it('rejects offset = 1 (must be <= 0)', async () => {
      const presets: unknown = [
        {
          id: 'positive-offset',
          kind: 'relative',
          unit: 'month',
          offset: 1,
          count: 1,
          name: null,
        },
      ];

      const response: FetchResponse = await fetchSettings({
        path: '/settings/date-presets',
        method: 'PUT',
        body: presets,
      });

      expect(response.status).toBe(400);
      expect(putUserSetting).not.toHaveBeenCalled();
    });

    it('rejects count = 0 (must be >= 1)', async () => {
      const presets: unknown = [
        {
          id: 'zero-count',
          kind: 'relative',
          unit: 'month',
          offset: 0,
          count: 0,
          name: null,
        },
      ];

      const response: FetchResponse = await fetchSettings({
        path: '/settings/date-presets',
        method: 'PUT',
        body: presets,
      });

      expect(response.status).toBe(400);
      expect(putUserSetting).not.toHaveBeenCalled();
    });

    it('rejects more than 50 presets', async () => {
      const presets: unknown = Array.from({ length: 51 }, (_, i) => ({
        id: `preset-${i}`,
        kind: 'relative',
        unit: 'month',
        offset: 0,
        count: 1,
        name: null,
      }));

      const response: FetchResponse = await fetchSettings({
        path: '/settings/date-presets',
        method: 'PUT',
        body: presets,
      });

      expect(response.status).toBe(400);
      expect(putUserSetting).not.toHaveBeenCalled();
    });

    it('rejects name that is empty after trim', async () => {
      const presets: unknown = [
        {
          id: 'empty-name',
          kind: 'relative',
          unit: 'month',
          offset: 0,
          count: 1,
          name: '   ',
        },
      ];

      const response: FetchResponse = await fetchSettings({
        path: '/settings/date-presets',
        method: 'PUT',
        body: presets,
      });

      expect(response.status).toBe(400);
      expect(putUserSetting).not.toHaveBeenCalled();
    });

    it('leaves putUserSetting to the requesting user’s own database (no user argument)', async () => {
      const presets: DatePresetList = [
        {
          id: 'test',
          kind: 'relative',
          unit: 'month',
          offset: 0,
          count: 1,
          name: null,
        },
      ];
      vi.mocked(putUserSetting).mockResolvedValueOnce(undefined);

      await fetchSettings({
        path: '/settings/date-presets',
        method: 'PUT',
        body: presets,
        user: 'bob',
      });

      expect(putUserSetting).toHaveBeenCalledWith({
        key: 'date-presets',
        value: presets,
      });
    });
  });

  describe('GET /settings/table-densities', () => {
    it('returns the default empty map when no stored row exists', async () => {
      vi.mocked(getUserSetting).mockResolvedValueOnce(undefined);

      const response: FetchResponse = await fetchSettings({
        path: '/settings/table-densities',
        method: 'GET',
      });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(DEFAULT_TABLE_DENSITIES);
      expect(getUserSetting).toHaveBeenCalledWith('table-densities');
    });

    it('returns the stored valid density map', async () => {
      const stored: Record<string, string> = {
        'transactions-list': 'spacious',
        categories: 'compact',
      };
      vi.mocked(getUserSetting).mockResolvedValueOnce(stored);

      const response: FetchResponse = await fetchSettings({
        path: '/settings/table-densities',
        method: 'GET',
      });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(stored);
    });

    it('returns 500 when the stored value is corrupt (unknown density)', async () => {
      vi.mocked(getUserSetting).mockResolvedValueOnce({ 'transactions-list': 'huge' });

      const response: FetchResponse = await fetchSettings({
        path: '/settings/table-densities',
        method: 'GET',
      });

      expect(response.status).toBe(500);
    });

    it('returns 500 when the stored value has an unknown view key', async () => {
      vi.mocked(getUserSetting).mockResolvedValueOnce({ 'no-such-view': 'compact' });

      const response: FetchResponse = await fetchSettings({
        path: '/settings/table-densities',
        method: 'GET',
      });

      expect(response.status).toBe(500);
    });
  });

  describe('PUT /settings/table-densities', () => {
    it('saves a valid density map and returns 204', async () => {
      vi.mocked(putUserSetting).mockResolvedValueOnce(undefined);
      const densities: Record<string, string> = {
        'transactions-list': 'compact',
        'transactions-by-category': 'comfortable',
      };

      const response: FetchResponse = await fetchSettings({
        path: '/settings/table-densities',
        method: 'PUT',
        body: densities,
      });

      expect(response.status).toBe(204);
      expect(putUserSetting).toHaveBeenCalledWith({
        key: 'table-densities',
        value: densities,
      });
    });

    it('saves an empty map and returns 204', async () => {
      vi.mocked(putUserSetting).mockResolvedValueOnce(undefined);

      const response: FetchResponse = await fetchSettings({
        path: '/settings/table-densities',
        method: 'PUT',
        body: {},
      });

      expect(response.status).toBe(204);
      expect(putUserSetting).toHaveBeenCalledWith({
        key: 'table-densities',
        value: {},
      });
    });

    it('rejects an unknown density with 400', async () => {
      const response: FetchResponse = await fetchSettings({
        path: '/settings/table-densities',
        method: 'PUT',
        body: { categories: 'huge' },
      });

      expect(response.status).toBe(400);
      expect(putUserSetting).not.toHaveBeenCalled();
    });

    it('rejects an unknown view key with 400', async () => {
      const response: FetchResponse = await fetchSettings({
        path: '/settings/table-densities',
        method: 'PUT',
        body: { 'no-such-view': 'compact' },
      });

      expect(response.status).toBe(400);
      expect(putUserSetting).not.toHaveBeenCalled();
    });

    it('rejects a bare string body with 400', async () => {
      const response: FetchResponse = await fetchSettings({
        path: '/settings/table-densities',
        method: 'PUT',
        body: 'compact',
      });

      expect(response.status).toBe(400);
      expect(putUserSetting).not.toHaveBeenCalled();
    });
  });

  describe('DELETE /settings/date-presets', () => {
    it('deletes the user setting and returns 204', async () => {
      vi.mocked(deleteUserSetting).mockResolvedValueOnce(undefined);

      const response: FetchResponse = await fetchSettings({
        path: '/settings/date-presets',
        method: 'DELETE',
      });

      expect(response.status).toBe(204);
      expect(deleteUserSetting).toHaveBeenCalledWith('date-presets');
      expect(deleteUserSetting).toHaveBeenCalledTimes(1);
    });

    it('leaves deleteUserSetting to the requesting user’s own database (no user argument)', async () => {
      vi.mocked(deleteUserSetting).mockResolvedValueOnce(undefined);

      await fetchSettings({
        path: '/settings/date-presets',
        method: 'DELETE',
        body: undefined,
        user: 'bob',
      });

      expect(deleteUserSetting).toHaveBeenCalledWith('date-presets');
    });
  });
});
