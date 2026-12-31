import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { AppUser, Role } from '@malva/shared/contracts/user';
import type { DataSource } from '../config/config';
import type { DatabaseConnectionRecord } from '../repositories/database-connection';
import {
  accessErrorOf,
  createAccessMiddleware,
  createAccessResolver,
  requireReadWriteRole,
  requireRole,
} from './access';
import type { Access } from './access';

const CONNECTION: DatabaseConnectionRecord = {} as DatabaseConnectionRecord;

interface Stored {
  readonly dataSource: DataSource;
  readonly connection: DatabaseConnectionRecord | null;
  readonly user: AppUser | null;
}

function resolve(username: string, stored: Stored): Promise<Access> {
  return createAccessResolver({
    config: { DATA_SOURCE: stored.dataSource, INITIAL_OWNER: 'initial' },
    appUsers: { find: async () => stored.user },
    databaseConnection: { get: async () => stored.connection },
  })(username);
}

function userWith(role: Role | null): AppUser {
  return { username: 'alice', role, requestedAt: null };
}

interface MockResponse {
  readonly res: Response;
  readonly status: Mock;
  readonly json: Mock;
}

function responseWith(locals: Record<string, unknown>): MockResponse {
  const json: Mock = vi.fn();
  const status: Mock = vi.fn().mockReturnValue({ json });
  return { res: { locals, status } as unknown as Response, status, json };
}

describe('createAccessResolver', () => {
  it('ignores stored roles while no connection is stored', async () => {
    const stored: Stored = { dataSource: 'postgres', connection: null, user: userWith('owner') };

    expect(await resolve('alice', stored)).toEqual({ role: null, accessRequested: false });
    expect(await resolve('initial', { ...stored, user: null })).toEqual({
      role: 'owner',
      accessRequested: false,
    });
  });

  it('uses only the stored role once a connection is stored', async () => {
    const stored: Stored = { dataSource: 'postgres', connection: CONNECTION, user: null };

    expect(await resolve('initial', stored)).toEqual({ role: null, accessRequested: false });
    expect(await resolve('alice', { ...stored, user: userWith('editor') })).toEqual({
      role: 'editor',
      accessRequested: false,
    });
    expect(await resolve('alice', { ...stored, user: userWith(null) })).toEqual({
      role: null,
      accessRequested: true,
    });
  });

  it.each(['local', 'demo'] as const)('leaves %s to the fixed users', async (dataSource) => {
    expect(await resolve('initial', { dataSource, connection: null, user: null })).toEqual({
      role: null,
      accessRequested: false,
    });
  });
});

describe('createAccessMiddleware', () => {
  it('hands a failing lookup to the error handler', async () => {
    const error: Error = new Error('app db down');
    const { res } = responseWith({ user: 'alice' });

    const passed: unknown = await new Promise<unknown>((next: NextFunction) => {
      createAccessMiddleware(async () => Promise.reject(error))({} as Request, res, next);
    });

    expect(passed).toBe(error);
    expect(res.locals).not.toHaveProperty('access');
  });

  it('throws without the auth middleware', () => {
    const { res } = responseWith({});
    const middleware = createAccessMiddleware(async () => ({
      role: 'owner',
      accessRequested: false,
    }));

    expect(() => middleware({} as Request, res, vi.fn())).toThrow('auth middleware');
  });
});

describe('requireRole', () => {
  it('throws when no role was resolved', () => {
    const next: Mock = vi.fn();
    const { res } = responseWith({ user: 'alice' });

    expect(() => requireRole('viewer')({} as Request, res, next)).toThrow('access middleware');
    expect(next).not.toHaveBeenCalled();
  });

  it.each(['admin', 'constructor', ''])('refuses the unknown role %j', (role: string) => {
    expect(accessErrorOf(role as Role, 'viewer')).toBe('role-not-sufficient');
  });
});

describe('requireReadWriteRole', () => {
  it.each([
    ['GET', true],
    ['HEAD', true],
    ['POST', false],
    ['PUT', false],
    ['PATCH', false],
    ['DELETE', false],
    ['OPTIONS', false],
    ['PROPFIND', false],
  ])('lets a viewer %s: %s', (method: string, allowed: boolean) => {
    const next: Mock = vi.fn();
    const { res, status, json } = responseWith({
      access: { role: 'viewer', accessRequested: false },
    });

    requireReadWriteRole({ read: 'viewer', write: 'editor' })({ method } as Request, res, next);

    expect(next).toHaveBeenCalledTimes(allowed ? 1 : 0);
    if (allowed) return;
    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith({ error: 'role-not-sufficient' });
  });
});
