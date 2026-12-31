import type { Me } from '@malva/shared/contracts/user';

/**
 * Where a user belongs: the app pages, the first-run setup (the owner, while there is no database)
 * or the access page (no role, or no database and no right to set one up). The route guards, the
 * navigation and the startup loads all follow this one rule.
 */
export type Landing = 'app' | 'setup' | 'access';

export function landingOf(me: Me): Landing {
  if (me.role === null) return 'access';
  if (me.database === 'configured') return 'app';
  return me.role === 'owner' ? 'setup' : 'access';
}
