import type { TranslationKey } from '../../core/models/translation.model';

/** Names a docked view in its saved layout. Renaming one drops the layout users have saved for it. */
export type DockedViewKey =
  'overview' | 'bank-connections' | 'accounts' | 'transactions' | 'categories';

export interface DockedView {
  readonly storageKey: DockedViewKey;
  readonly titleKey: TranslationKey;
}

const TITLE_KEYS: Readonly<Record<DockedViewKey, TranslationKey>> = {
  overview: 'nav.overview',
  'bank-connections': 'bankConnections.title',
  accounts: 'nav.accounts',
  transactions: 'nav.transactions',
  categories: 'nav.categories',
};

/**
 * Every docked view in the order of the navigation, for places that must not load the views'
 * layouts: those bring the panels and dockview with them.
 */
export const DOCKED_VIEWS: readonly DockedView[] = (
  Object.keys(TITLE_KEYS) as readonly DockedViewKey[]
).map((key: DockedViewKey): DockedView => ({ storageKey: key, titleKey: TITLE_KEYS[key] }));
