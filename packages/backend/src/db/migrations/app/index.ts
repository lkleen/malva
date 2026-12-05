import type { Migration } from '../migration';
import { appMigration0001 } from './0001-initial';

/** All app database migrations, in order. */
export const appMigrations: readonly Migration[] = [appMigration0001];
