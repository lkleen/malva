import type { SyncInterval } from '@malva/shared/contracts/bank-connections';
import type { TranslationKey } from '../../core/models/translation.model';

/** The choices of automatic sync, as the wizard and the settings offer them. */
export const INTERVAL_LABEL_KEYS: Record<SyncInterval, TranslationKey> = {
  off: 'bankConnections.interval.off',
  '6h': 'bankConnections.interval.6h',
  daily: 'bankConnections.interval.daily',
  weekly: 'bankConnections.interval.weekly',
};

export const INTERVALS: readonly SyncInterval[] = Object.keys(
  INTERVAL_LABEL_KEYS,
) as SyncInterval[];
