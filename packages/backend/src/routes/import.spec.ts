import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  HibiscusContents,
  HibiscusSource,
  ImportStatus,
} from '@malva/shared/contracts/import';
import type { DataSource } from '../config/config';
import { runWithUserContext } from '../db/database';
import type { Db } from '../db/database';
import { createTestDb } from '../db/test-db';
import { beginReconfiguring, endReconfiguring } from '../db/user-activity';
import { HibiscusSourceError } from '../import/hibiscus-reader';
import type { HibiscusData, HibiscusReader } from '../import/hibiscus-reader';
import { ImportService } from '../import/import-service';
import { konto, umsatz, umsatztyp } from '../import/testing/hibiscus-fixtures';
import { createImportRouter } from './import';

interface HttpResponse {
  status: number;
  body: unknown;
  text: string;
}

const USER: string = 'alice';
const PASSWORD: string = 'maria-pass-0815-secret';
const SOURCE: HibiscusSource = {
  host: 'Hibiscus-DB',
  port: 3306,
  name: 'hibiscus',
  user: 'hibiscus',
  password: PASSWORD,
};
const CONTENTS: HibiscusContents = {
  accounts: 1,
  transactions: 1,
  categories: 1,
  taxSections: false,
  taxTags: false,
  settings: false,
};
const DATA: HibiscusData = {
  accounts: [konto({ id: 1 })],
  categories: [umsatztyp({ id: 2 })],
  transactions: [umsatz({ id: 3, konto_id: 1, umsatztyp_id: 2 })],
  taxSections: null,
  taxTags: null,
  settings: null,
};

/** Serves `DATA`; a set `failure` is thrown by both calls instead. */
const reader: HibiscusReader & { failure: Error | null } = {
  failure: null,
  async inspect(): Promise<HibiscusContents> {
    if (this.failure !== null) throw this.failure;
    return CONTENTS;
  },
  async read(): Promise<HibiscusData> {
    if (this.failure !== null) throw this.failure;
    return DATA;
  },
};

let db: Db;
let server: ReturnType<Express['listen']>;
let baseUrl: string;

async function send(method: string, path: string, body?: unknown): Promise<HttpResponse> {
  const response: globalThis.Response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text: string = await response.text();
  return { status: response.status, body: text.length > 0 ? JSON.parse(text) : null, text };
}

function router(dataSource: DataSource): express.Router {
  return createImportRouter({
    imports: new ImportService({
      dataSource,
      allowedHosts: [{ host: 'hibiscus-db', port: 3306 }],
      reader,
    }),
  });
}

beforeAll(
  () =>
    new Promise<void>((resolve: () => void) => {
      const app: Express = express();
      app.use(express.json());
      // Stands in for `auth` + `user-db`: the request runs on the user's database.
      app.use((_req: Request, _res: Response, next: NextFunction): void => {
        runWithUserContext({ user: USER, database: db }, next);
      });
      app.use('/import', router('postgres'));
      app.use('/local/import', router('local'));
      app.use('/demo/import', router('demo'));
      // eslint-disable-next-line @typescript-eslint/max-params, @typescript-eslint/no-unused-vars
      app.use((err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
        res.status(500).json({ error: 'Internal Server Error' });
      });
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
    new Promise<void>((resolve: () => void) => {
      server.close(() => resolve());
    }),
);

beforeEach(async () => {
  db = await createTestDb();
  reader.failure = null;
});

describe('GET /import/status', () => {
  it('answers available on an empty database', async () => {
    const response: HttpResponse = await send('GET', '/import/status');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ available: true, reason: null } satisfies ImportStatus);
  });

  it('answers not-empty once data exists', async () => {
    await db.execute(`INSERT INTO categories (name) VALUES ('x')`);
    expect((await send('GET', '/import/status')).body).toEqual({
      available: false,
      reason: 'not-empty',
    });
  });

  it('answers demo-mode with the demo data', async () => {
    expect((await send('GET', '/demo/import/status')).body).toEqual({
      available: false,
      reason: 'demo-mode',
    });
  });
});

describe('POST /import/hibiscus/test', () => {
  it('answers the contents', async () => {
    const response: HttpResponse = await send('POST', '/import/hibiscus/test', SOURCE);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, contents: CONTENTS, error: null });
  });

  it('answers ok: false without the password when the connection fails', async () => {
    reader.failure = new HibiscusSourceError(`Access denied using password ${PASSWORD}`);
    const response: HttpResponse = await send('POST', '/import/hibiscus/test', SOURCE);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ ok: false, contents: null });
    expect(response.text).not.toContain(PASSWORD);
  });

  it('answers 400 host-not-allowed for a host off the allowlist in postgres mode', async () => {
    const response: HttpResponse = await send('POST', '/import/hibiscus/test', {
      ...SOURCE,
      port: 3307,
    });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'host-not-allowed' });
  });

  it('allows any host in local mode', async () => {
    const response: HttpResponse = await send('POST', '/local/import/hibiscus/test', {
      ...SOURCE,
      host: 'anywhere',
    });
    expect(response.status).toBe(200);
  });

  it('answers 409 demo-mode with the demo data', async () => {
    const response: HttpResponse = await send('POST', '/demo/import/hibiscus/test', SOURCE);
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'demo-mode' });
  });

  it.each([
    ['port 0', { ...SOURCE, port: 0 }],
    ['port 65536', { ...SOURCE, port: 65536 }],
    ['a fractional port', { ...SOURCE, port: 33.5 }],
    ['an empty host', { ...SOURCE, host: '  ' }],
    ['an empty name', { ...SOURCE, name: '' }],
    ['an empty user', { ...SOURCE, user: '' }],
    ['an empty password', { ...SOURCE, password: '' }],
    ['no password', { host: 'hibiscus-db', port: 3306, name: 'h', user: 'h' }],
    ['an unknown field', { ...SOURCE, extra: 1 }],
  ])('answers 400 for %s without echoing the password', async (_case: string, body: unknown) => {
    const response: HttpResponse = await send('POST', '/import/hibiscus/test', body);
    expect(response.status).toBe(400);
    expect(response.text).not.toContain(PASSWORD);
  });
});

describe('POST /import/hibiscus', () => {
  it('imports and answers the counts', async () => {
    const response: HttpResponse = await send('POST', '/import/hibiscus', SOURCE);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      accounts: 1,
      transactions: 1,
      categories: 1,
      taxSections: 0,
      taxTags: 0,
      settings: 0,
      skippedReferences: 0,
    });
  });

  it('answers 409 not-empty when the database holds data', async () => {
    await db.execute(`INSERT INTO categories (name) VALUES ('x')`);
    const response: HttpResponse = await send('POST', '/import/hibiscus', SOURCE);
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'not-empty' });
  });

  it('answers 409 demo-mode with the demo data', async () => {
    const response: HttpResponse = await send('POST', '/demo/import/hibiscus', SOURCE);
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'demo-mode' });
  });

  it('answers 409 busy while the user reconfigures', async () => {
    beginReconfiguring(USER);
    try {
      const response: HttpResponse = await send('POST', '/import/hibiscus', SOURCE);
      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: 'busy' });
    } finally {
      endReconfiguring(USER);
    }
  });

  it('answers 400 host-not-allowed in postgres mode, imports from any host in local mode', async () => {
    const elsewhere: HibiscusSource = { ...SOURCE, host: 'elsewhere' };
    const refused: HttpResponse = await send('POST', '/import/hibiscus', elsewhere);
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({ error: 'host-not-allowed' });

    const imported: HttpResponse = await send('POST', '/local/import/hibiscus', elsewhere);
    expect(imported.status).toBe(200);
  });

  it('answers 400 source-failed with a message that does not hold the password', async () => {
    reader.failure = new HibiscusSourceError(`Access denied using password ${PASSWORD}`);
    const response: HttpResponse = await send('POST', '/import/hibiscus', SOURCE);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: 'source-failed' });
    expect((response.body as { message: string }).message).toContain('Access denied');
    expect(response.text).not.toContain(PASSWORD);
  });

  it('hands an unexpected error to the error handler', async () => {
    reader.failure = new Error('boom');
    const response: HttpResponse = await send('POST', '/import/hibiscus', SOURCE);
    expect(response.status).toBe(500);
  });

  it('answers 400 for an invalid body', async () => {
    const response: HttpResponse = await send('POST', '/import/hibiscus', {
      ...SOURCE,
      port: '3306',
    });
    expect(response.status).toBe(400);
    expect(response.text).not.toContain(PASSWORD);
  });
});
