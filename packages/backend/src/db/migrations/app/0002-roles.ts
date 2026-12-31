import type { Db } from '../../database';
import type { Migration } from '../migration';

/**
 * One finance database for the installation, shared by users with roles. `app_users` holds each
 * user's role (`NULL` = an open access request), `database_connection` the single connection, its
 * password AES-256-GCM encrypted (`CREDENTIALS_KEY`). The per-user connections of 0001 are dropped
 * without being carried over: the connection is entered once more in setup.
 */
export const appMigration0002: Migration = {
  version: 2,
  name: 'roles',

  async up(tx: Db): Promise<void> {
    await tx.execute('DROP TABLE app_users');
    await tx.execute(
      `CREATE TABLE app_users (
         username     TEXT PRIMARY KEY,
         role         TEXT CHECK (role IN ('owner', 'editor', 'viewer')),
         requested_at TIMESTAMPTZ,
         updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    );
    // The check on the primary key allows exactly one row.
    await tx.execute(
      `CREATE TABLE database_connection (
         id                     BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
         db_host                TEXT NOT NULL,
         db_port                INTEGER NOT NULL,
         db_name                TEXT NOT NULL,
         db_user                TEXT NOT NULL,
         db_password_ciphertext BYTEA NOT NULL,
         db_password_iv         BYTEA NOT NULL,
         db_password_tag        BYTEA NOT NULL,
         version                INTEGER NOT NULL DEFAULT 0,
         updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    );
  },
};
