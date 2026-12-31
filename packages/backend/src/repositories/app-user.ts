import type { AppUser, Role } from '@malva/shared/contracts/user';
import type { Db } from '../db/database';
import { LastOwnerError, UnknownUserError } from './repository-errors';

interface AppUserRow {
  username: string;
  role: Role | null;
  requested_at: string | null;
}

/** The users of the installation (`app_users` in the app database): roles and access requests. */
export interface AppUserRepository {
  /** The user or their open access request; `null` when there is neither. */
  find(username: string): Promise<AppUser | null>;
  /** Everyone: open access requests first, then by username. */
  list(): Promise<AppUser[]>;
  /** Records an access request; nothing changes when the user already has a row. */
  requestAccess(username: string): Promise<void>;
  /**
   * Grants or changes the role. Throws `UnknownUserError` without a user or request of that name,
   * and `LastOwnerError` when no owner would be left.
   */
  setRole(username: string, role: Role): Promise<void>;
  /** Declines a request or removes a user; same errors as `setRole`. */
  remove(username: string): Promise<void>;
}

function toAppUser(row: AppUserRow): AppUser {
  return { username: row.username, role: row.role, requestedAt: row.requested_at };
}

/**
 * Locks every owner row until the transaction ends, always in the same order, so that changes to
 * owners run one after the other.
 */
async function lockOwners(tx: Db): Promise<string[]> {
  const rows = await tx.query<{ username: string }>(
    `SELECT username FROM app_users WHERE role = 'owner' ORDER BY username FOR UPDATE`,
  );
  return rows.map((row): string => row.username);
}

/**
 * Locks the owners and then `username`, for a change that leaves the user with `role` (`null`: no
 * row). Throws when the user is unknown or is the only owner and would stop being one.
 *
 * Under READ COMMITTED a locking query that had to wait doesn't see owners promoted by the
 * transaction it waited for. So the user's row is read and locked by a statement of its own, and
 * the owners are queried again before an owner is demoted or removed: that sees every committed
 * owner, and keeps the remaining one locked until this change is committed.
 */
async function lockForChange(tx: Db, username: string, role: Role | null): Promise<void> {
  await lockOwners(tx);
  const rows = await tx.query<{ role: Role | null }>(
    'SELECT role FROM app_users WHERE username = $1 FOR UPDATE',
    [username],
  );
  const target = rows[0];
  if (target === undefined) throw new UnknownUserError();
  if (target.role !== 'owner' || role === 'owner') return;

  const owners: string[] = await lockOwners(tx);
  if (!owners.some((owner: string): boolean => owner !== username)) throw new LastOwnerError();
}

/** `app_users` in the app database. */
export class PostgresAppUserRepository implements AppUserRepository {
  constructor(private readonly appDb: Db) {}

  async find(username: string): Promise<AppUser | null> {
    const rows = await this.appDb.query<AppUserRow>(
      'SELECT username, role, requested_at FROM app_users WHERE username = $1',
      [username],
    );
    const row = rows[0];
    return row === undefined ? null : toAppUser(row);
  }

  async list(): Promise<AppUser[]> {
    // `false` sorts first: the rows without a role are the open requests.
    const rows = await this.appDb.query<AppUserRow>(
      `SELECT username, role, requested_at FROM app_users
       ORDER BY role IS NOT NULL, username`,
    );
    return rows.map(toAppUser);
  }

  async requestAccess(username: string): Promise<void> {
    await this.appDb.execute(
      `INSERT INTO app_users (username, requested_at) VALUES ($1, now())
       ON CONFLICT (username) DO NOTHING`,
      [username],
    );
  }

  async setRole(username: string, role: Role): Promise<void> {
    await this.appDb.transaction(async (tx: Db): Promise<void> => {
      await lockForChange(tx, username, role);
      await tx.execute('UPDATE app_users SET role = $2, updated_at = now() WHERE username = $1', [
        username,
        role,
      ]);
    });
  }

  async remove(username: string): Promise<void> {
    await this.appDb.transaction(async (tx: Db): Promise<void> => {
      await lockForChange(tx, username, null);
      await tx.execute('DELETE FROM app_users WHERE username = $1', [username]);
    });
  }
}
