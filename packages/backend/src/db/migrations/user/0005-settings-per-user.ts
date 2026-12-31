import type { Db } from '../../database';
import type { Migration } from '../migration';

/**
 * Settings become per user: the users of an installation share one database. The existing rows
 * belong to nobody identifiable, so they are deleted and date presets and table densities return
 * to their defaults.
 */
export const userMigration0005: Migration = {
  version: 5,
  name: 'settings-per-user',

  async up(tx: Db): Promise<void> {
    await tx.execute('DELETE FROM settings');
    await tx.execute('ALTER TABLE settings ADD COLUMN username TEXT NOT NULL');
    await tx.execute('ALTER TABLE settings DROP CONSTRAINT settings_pkey');
    await tx.execute('ALTER TABLE settings ADD PRIMARY KEY (username, key)');
  },
};
