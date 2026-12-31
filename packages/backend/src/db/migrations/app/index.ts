import type { Migration } from '../migration';
import { appMigration0001 } from './0001-initial';
import { appMigration0002 } from './0002-roles';

/** All app database migrations, in order. */
export const appMigrations: readonly Migration[] = [appMigration0001, appMigration0002];
