import type { AddressInfo } from 'node:net';
import type { Mock } from 'vitest';
import express, { Express } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CategoryCreateRequest,
  CategoryEditableFields,
  CategoryRow,
  CategoryUpdateRequest,
} from '@malva/shared/contracts/categories';
import { createCategoriesRouter } from './categories';

import { MissingReferenceError } from '../repositories/repository-errors';
import type { MissingReference } from '../repositories/repository-errors';
import type { CategoryRepository } from '../repositories/category';

const createCategory: Mock<CategoryRepository['create']> = vi.fn<CategoryRepository['create']>();
const updateCategory: Mock<CategoryRepository['update']> = vi.fn<CategoryRepository['update']>();
const categories: CategoryRepository = {
  list: vi.fn<CategoryRepository['list']>(),
  create: createCategory,
  update: updateCategory,
};

interface HttpResponse {
  status: number;
  body: unknown;
}

let server: ReturnType<Express['listen']>;
let baseUrl: string;

const fields: CategoryEditableFields = {
  name: 'Food',
  parent_id: null,
  number: null,
  pattern: null,
  is_regex: false,
  kind: 'expense',
  color: '#ff000a',
  comment: null,
  account_id: null,
  account_category: null,
  skip_in_reports: false,
};
const validBody: CategoryUpdateRequest = {
  expected: fields,
  next: { ...fields, name: 'Meals' },
  taxTag: { expected: null, next: 'St-WK' },
};
const createBody: CategoryCreateRequest = { ...fields, taxTag: null };

async function send(method: string, path: string, body: unknown): Promise<HttpResponse> {
  const response: Response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const contentType: string | null = response.headers.get('content-type');
  const responseBody: unknown = contentType?.includes('application/json')
    ? await response.json()
    : null;
  return { status: response.status, body: responseBody };
}

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      const app: Express = express();
      app.use(express.json({ limit: '5mb' }));
      app.use('/categories', createCategoriesRouter({ categories }));
      /* eslint-disable @typescript-eslint/no-unused-vars,@typescript-eslint/max-params */
      app.use(
        (
          _err: Error,
          _req: express.Request,
          res: express.Response,
          _next: express.NextFunction,
        ): void => {
          res.status(500).json({ error: 'Internal Server Error' });
        },
      );
      /* eslint-enable @typescript-eslint/no-unused-vars,@typescript-eslint/max-params */
      server = app.listen(0, () => {
        const address: AddressInfo | string | null = server.address();
        if (address === null || typeof address === 'string') {
          throw new Error('Test server has no port');
        }
        baseUrl = `http://localhost:${address.port}`;
        resolve();
      });
    }),
);

afterAll(
  () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
    }),
);

function missing(reference: MissingReference): Error {
  return new MissingReferenceError(reference);
}

describe('categories router POST /', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 201 with the created row', async () => {
    const created: CategoryRow = { id: 5, ...fields };
    vi.mocked(createCategory).mockResolvedValueOnce(created);

    const response: HttpResponse = await send('POST', '/categories', createBody);

    expect(response.status).toBe(201);
    expect(response.body).toEqual(created);
    expect(createCategory).toHaveBeenCalledWith(createBody);
  });

  it.each([
    ['empty name', { ...createBody, name: '   ' }],
    ['overlong number', { ...createBody, number: '1'.repeat(17) }],
    ['bad color', { ...createBody, color: '255,0,10' }],
    ['upper-case color', { ...createBody, color: '#FF000A' }],
    ['bad kind', { ...createBody, kind: 'transfer' }],
    ['numeric is_regex', { ...createBody, is_regex: 1 }],
    ['unknown key', { ...createBody, id: 1 }],
    ['non-positive parent', { ...createBody, parent_id: 0 }],
  ])('returns 400 for %s', async (_label: string, body: unknown) => {
    const response: HttpResponse = await send('POST', '/categories', body);

    expect(response.status).toBe(400);
    expect(createCategory).not.toHaveBeenCalled();
  });

  it('trims the name', async () => {
    vi.mocked(createCategory).mockResolvedValueOnce({ id: 5, ...fields });

    await send('POST', '/categories', { ...createBody, name: '  Food ' });

    expect(createCategory).toHaveBeenCalledWith(createBody);
  });

  it('returns 400 for an unknown parent or account', async () => {
    vi.mocked(createCategory).mockRejectedValueOnce(missing('parent'));
    expect((await send('POST', '/categories', createBody)).body).toEqual({
      error: 'Unknown parent',
    });

    vi.mocked(createCategory).mockRejectedValueOnce(missing('account'));
    expect((await send('POST', '/categories', createBody)).body).toEqual({
      error: 'Unknown account',
    });
  });

  it('passes a tax tag on and rejects a malformed or missing one', async () => {
    vi.mocked(createCategory).mockResolvedValue({ id: 5, ...fields });

    expect((await send('POST', '/categories', { ...createBody, taxTag: 'St-0' })).status).toBe(201);
    expect(createCategory).toHaveBeenCalledWith({ ...createBody, taxTag: 'St-0' });
    expect((await send('POST', '/categories', { ...createBody, taxTag: 'St X' })).status).toBe(400);
    expect((await send('POST', '/categories', fields)).status).toBe(400);
  });

  it('returns 400 for an unknown tax section', async () => {
    vi.mocked(createCategory).mockRejectedValueOnce(missing('tax-section'));
    expect((await send('POST', '/categories', createBody)).body).toEqual({
      error: 'Unknown tax section',
    });
  });

  it('returns 500 for other errors', async () => {
    vi.mocked(createCategory).mockRejectedValueOnce(new Error('boom'));

    expect((await send('POST', '/categories', createBody)).status).toBe(500);
  });
});

describe('categories router PUT /:id', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 204 and passes id and body to the repository', async () => {
    vi.mocked(updateCategory).mockResolvedValueOnce('updated');

    const response: HttpResponse = await send('PUT', '/categories/42', validBody);

    expect(response.status).toBe(204);
    expect(updateCategory).toHaveBeenCalledWith(42, validBody);
  });

  it('returns 400 { error: cycle } on a cycle', async () => {
    vi.mocked(updateCategory).mockResolvedValueOnce('cycle');

    const response: HttpResponse = await send('PUT', '/categories/42', validBody);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'cycle' });
  });

  it('returns 404 and 409 for not-found and conflict', async () => {
    vi.mocked(updateCategory).mockResolvedValueOnce('not-found');
    expect((await send('PUT', '/categories/42', validBody)).status).toBe(404);

    vi.mocked(updateCategory).mockResolvedValueOnce('conflict');
    const response: HttpResponse = await send('PUT', '/categories/42', validBody);
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'conflict' });
  });

  it.each(['abc', '0', '-1', '1.5'])('returns 400 for id %s', async (id: string) => {
    const response: HttpResponse = await send('PUT', `/categories/${id}`, validBody);

    expect(response.status).toBe(400);
    expect(updateCategory).not.toHaveBeenCalled();
  });

  it('returns 400 for an invalid or incomplete body', async () => {
    expect((await send('PUT', '/categories/42', { next: fields })).status).toBe(400);
    expect((await send('PUT', '/categories/42', { ...validBody, extra: 1 })).status).toBe(400);
    expect(updateCategory).not.toHaveBeenCalled();
  });

  it('returns 400 for an unknown tax section', async () => {
    vi.mocked(updateCategory).mockRejectedValueOnce(missing('tax-section'));
    expect((await send('PUT', '/categories/42', validBody)).body).toEqual({
      error: 'Unknown tax section',
    });
  });

  it('returns 400 when the tax tag is missing', async () => {
    const withoutTag: Pick<CategoryUpdateRequest, 'expected' | 'next'> = {
      expected: validBody.expected,
      next: validBody.next,
    };
    expect((await send('PUT', '/categories/42', withoutTag)).status).toBe(400);
  });

  it('returns 400 for an unknown parent or account', async () => {
    vi.mocked(updateCategory).mockRejectedValueOnce(missing('parent'));
    const response: HttpResponse = await send('PUT', '/categories/42', validBody);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Unknown parent' });
  });

  it('returns 500 for other errors', async () => {
    vi.mocked(updateCategory).mockRejectedValueOnce(new Error('boom'));

    expect((await send('PUT', '/categories/42', validBody)).status).toBe(500);
  });
});
