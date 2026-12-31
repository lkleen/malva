import { createServer } from 'node:net';
import type { AddressInfo, Server } from 'node:net';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseConnectionTestResponse } from '@malva/shared/contracts/user';
import { testDatabaseConnection } from './connection';

const PASSWORD = 's3cret-pw-4711';

/** A port nothing listens on: bound once, then closed again. */
let closedPort: number;

beforeAll(async () => {
  const server: Server = createServer();
  await new Promise<void>((resolve: () => void) => server.listen(0, '127.0.0.1', resolve));
  closedPort = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve: () => void) => server.close(() => resolve()));
});

describe('testDatabaseConnection', () => {
  it('answers ok: false with the error when the connection fails', async () => {
    const result: DatabaseConnectionTestResponse = await testDatabaseConnection({
      host: '127.0.0.1',
      port: closedPort,
      name: 'malva',
      user: 'malva',
      password: PASSWORD,
    });

    expect(result.ok).toBe(false);
    expect(result.schema).toBeNull();
    expect(result.error).toEqual(expect.any(String));
  });

  it('masks every occurrence of the password in the error', async () => {
    // The host name puts the password into the resolver's error text.
    const result: DatabaseConnectionTestResponse = await testDatabaseConnection({
      host: `${PASSWORD}.${PASSWORD}.invalid`,
      port: 5432,
      name: 'malva',
      user: 'malva',
      password: PASSWORD,
    });

    expect(result.ok).toBe(false);
    expect(result.error).not.toContain(PASSWORD);
    expect(result.error).toContain('***.***.invalid');
  });
});
