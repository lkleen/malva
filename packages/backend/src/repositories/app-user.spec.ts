import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppUser } from '@malva/shared/contracts/user';
import { createTestAppDb } from '../db/test-db';
import type { Db } from '../db/database';
import { PostgresAppUserRepository } from './app-user';
import { LastOwnerError, UnknownUserError } from './repository-errors';

// PGlite has a single connection, so two owners changing each other at once can't be tested here.
describe('PostgresAppUserRepository', () => {
  let appDb: Db;
  let repo: PostgresAppUserRepository;

  beforeEach(async () => {
    appDb = await createTestAppDb();
    repo = new PostgresAppUserRepository(appDb);
  });

  afterEach(async () => {
    await appDb.close();
  });

  async function addOwner(username: string): Promise<void> {
    await appDb.execute(`INSERT INTO app_users (username, role) VALUES ($1, 'owner')`, [username]);
  }

  describe('find', () => {
    it('returns null for an unknown user', async () => {
      expect(await repo.find('alice')).toBeNull();
    });

    it('returns a user who never asked without a request time', async () => {
      await addOwner('alice');

      expect(await repo.find('alice')).toEqual({
        username: 'alice',
        role: 'owner',
        requestedAt: null,
      });
    });
  });

  describe('list', () => {
    it('returns open requests first, each group by username', async () => {
      await addOwner('alice');
      await addOwner('bob');
      await repo.requestAccess('zoe');
      await repo.requestAccess('carol');

      const users: AppUser[] = await repo.list();

      expect(users.map((user: AppUser): string => user.username)).toEqual([
        'carol',
        'zoe',
        'alice',
        'bob',
      ]);
    });
  });

  describe('requestAccess', () => {
    it('records an open request with its time, once', async () => {
      await repo.requestAccess('carol');
      const first: AppUser | null = await repo.find('carol');

      await repo.requestAccess('carol');

      expect(first).toEqual({ username: 'carol', role: null, requestedAt: expect.any(String) });
      expect(await repo.find('carol')).toEqual(first);
    });

    it('never changes a user with a role', async () => {
      await addOwner('alice');

      await repo.requestAccess('alice');

      expect(await repo.find('alice')).toEqual({
        username: 'alice',
        role: 'owner',
        requestedAt: null,
      });
    });
  });

  describe('setRole', () => {
    it('grants a role to a request and keeps its time', async () => {
      await repo.requestAccess('carol');

      await repo.setRole('carol', 'viewer');

      expect(await repo.find('carol')).toEqual({
        username: 'carol',
        role: 'viewer',
        requestedAt: expect.any(String),
      });
    });

    it('throws for an unknown user and creates none', async () => {
      await expect(repo.setRole('nobody', 'owner')).rejects.toBeInstanceOf(UnknownUserError);
      expect(await repo.list()).toEqual([]);
    });

    it('refuses to demote the last owner', async () => {
      await addOwner('alice');

      await expect(repo.setRole('alice', 'editor')).rejects.toBeInstanceOf(LastOwnerError);
      expect((await repo.find('alice'))?.role).toBe('owner');
    });

    it('accepts setting the last owner to owner again', async () => {
      await addOwner('alice');

      await repo.setRole('alice', 'owner');

      expect((await repo.find('alice'))?.role).toBe('owner');
    });

    it('demotes an owner while another one is left', async () => {
      await addOwner('alice');
      await addOwner('bob');

      await repo.setRole('alice', 'viewer');

      expect((await repo.find('alice'))?.role).toBe('viewer');
      await expect(repo.setRole('bob', 'viewer')).rejects.toBeInstanceOf(LastOwnerError);
    });
  });

  describe('remove', () => {
    it('declines a request, after which the user may ask again', async () => {
      await repo.requestAccess('carol');

      await repo.remove('carol');

      expect(await repo.find('carol')).toBeNull();
      await repo.requestAccess('carol');
      expect((await repo.find('carol'))?.role).toBeNull();
    });

    it('throws for an unknown user', async () => {
      await expect(repo.remove('nobody')).rejects.toBeInstanceOf(UnknownUserError);
    });

    it('refuses to remove the last owner, but removes one of two', async () => {
      await addOwner('alice');
      await addOwner('bob');

      await repo.remove('alice');

      expect(await repo.find('alice')).toBeNull();
      await expect(repo.remove('bob')).rejects.toBeInstanceOf(LastOwnerError);
      expect((await repo.find('bob'))?.role).toBe('owner');
    });
  });

  it('does not name the user in its error messages', async () => {
    await addOwner('alice@example.com');

    await expect(repo.remove('alice@example.com')).rejects.toThrow(
      'The last owner cannot be removed or demoted',
    );
    await expect(repo.remove('bob@example.com')).rejects.toThrow('No such user or access request');
  });
});
