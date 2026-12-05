import type { Db } from '../../database';
import type { Migration } from '../migration';

export const appMigration0001: Migration = {
  version: 1,
  name: 'initial',

  async up(tx: Db): Promise<void> {
    // app_users table: user database configuration
    await tx.execute(`
      CREATE TABLE app_users (
        username TEXT PRIMARY KEY,
        db_host TEXT NOT NULL,
        db_port INTEGER NOT NULL,
        db_name TEXT NOT NULL,
        db_user TEXT NOT NULL,
        db_password_ciphertext BYTEA NOT NULL,
        db_password_iv BYTEA NOT NULL,
        db_password_tag BYTEA NOT NULL,
        db_version INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    // Unique constraint on (lower(db_host), db_port, db_name) to prevent multiple users
    // from using the same database
    await tx.execute(`
      CREATE UNIQUE INDEX idx_app_users_database
        ON app_users (lower(db_host), db_port, db_name)
    `);
  },
};
