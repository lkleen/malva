import type { Migration } from '../migration';
import { userMigration0001 } from './0001-initial';

/** All user database migrations, in order. */
export const userMigrations: readonly Migration[] = [userMigration0001];
