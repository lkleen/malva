import type { Db } from '../../database';
import type { Migration } from '../migration';

/**
 * FinTS bank connections (one per online-banking login), the accounts linked to them and the
 * history of their syncs. The PIN is stored only AES-256-GCM encrypted (`CREDENTIALS_KEY`), as
 * ciphertext, IV and tag together or not at all. Removing a connection keeps its accounts and
 * their transactions: they lose the link and show under "Other accounts".
 */
export const userMigration0004: Migration = {
  version: 4,
  name: 'bank-connections',

  async up(tx: Db): Promise<void> {
    await tx.execute(
      `CREATE TABLE bank_connections (
         id                  SERIAL PRIMARY KEY,
         bank_code           TEXT NOT NULL CHECK (bank_code ~ '^[0-9]{8}$'),
         bank_name           TEXT NOT NULL,
         server_url          TEXT NOT NULL CHECK (server_url LIKE 'https://%'),
         login_name          TEXT NOT NULL,
         customer_id         TEXT,
         tan_method          TEXT NOT NULL,
         tan_medium          TEXT,
         pin_ciphertext      BYTEA,
         pin_iv              BYTEA,
         pin_tag             BYTEA,
         banking_information JSONB NOT NULL,
         sync_interval       TEXT NOT NULL DEFAULT 'off'
           CHECK (sync_interval IN ('off', '6h', 'daily', 'weekly')),
         paused_reason       TEXT
           CHECK (paused_reason IN ('tan-required', 'pin-rejected', 'consent-expired')),
         consent_valid_until DATE,
         last_sync_at        TIMESTAMPTZ,
         last_sync_status    TEXT CHECK (last_sync_status IN ('ok', 'failed', 'tan-required')),
         created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
         CONSTRAINT bank_connections_pin_complete CHECK (
           (pin_ciphertext IS NULL AND pin_iv IS NULL AND pin_tag IS NULL)
           OR (pin_ciphertext IS NOT NULL AND pin_iv IS NOT NULL AND pin_tag IS NOT NULL)
         ),
         CONSTRAINT bank_connections_sync_needs_pin CHECK (
           sync_interval = 'off' OR pin_ciphertext IS NOT NULL
         )
       )`,
    );
    await tx.execute(
      `ALTER TABLE accounts
         ADD COLUMN bank_connection_id INTEGER
           REFERENCES bank_connections (id) ON DELETE SET NULL,
         ADD COLUMN bank_account_number TEXT,
         ADD COLUMN bank_subaccount TEXT`,
    );
    // A bank account is linked to one Malva account per connection. NULLS NOT DISTINCT: a missing
    // sub-account still counts as the same account.
    await tx.execute(
      `CREATE UNIQUE INDEX accounts_bank_account_unique
         ON accounts (bank_connection_id, bank_account_number, bank_subaccount) NULLS NOT DISTINCT
         WHERE bank_connection_id IS NOT NULL`,
    );
    await tx.execute(
      `CREATE TABLE sync_runs (
         id                 SERIAL PRIMARY KEY,
         bank_connection_id INTEGER NOT NULL REFERENCES bank_connections (id) ON DELETE CASCADE,
         trigger            TEXT NOT NULL CHECK (trigger IN ('manual', 'scheduled', 'setup')),
         started_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
         ended_at           TIMESTAMPTZ,
         status             TEXT CHECK (status IN ('ok', 'failed', 'tan-required')),
         new_count          INTEGER NOT NULL DEFAULT 0,
         error_code         TEXT,
         CONSTRAINT sync_runs_finished_together CHECK ((ended_at IS NULL) = (status IS NULL))
       )`,
    );
    await tx.execute(
      `CREATE INDEX sync_runs_connection_started ON sync_runs (bank_connection_id, started_at DESC)`,
    );
  },
};
