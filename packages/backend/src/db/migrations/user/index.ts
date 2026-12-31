import type { Migration } from '../migration';
import { userMigration0001 } from './0001-initial';
import { userMigration0002 } from './0002-statement-import';
import { userMigration0003 } from './0003-account-type';
import { userMigration0004 } from './0004-bank-connections';
import { userMigration0005 } from './0005-settings-per-user';

/** All user database migrations, in order. */
export const userMigrations: readonly Migration[] = [
  userMigration0001,
  userMigration0002,
  userMigration0003,
  userMigration0004,
  userMigration0005,
];
