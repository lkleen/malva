import type { DockviewMessages } from 'dockview-angular';
import type { TranslationService } from '../../core/services/translation.service';

/** What dockview says to assistive technology, in the active language. */
export function dockingMessages(i18n: TranslationService): Partial<DockviewMessages> {
  return {
    panelOpened: (title: string): string => i18n.t('docking.announce.opened', { title }),
    panelClosed: (title: string): string => i18n.t('docking.announce.closed', { title }),
    groupMaximized: (title: string): string => i18n.t('docking.announce.maximized', { title }),
    groupRestored: (title: string): string => i18n.t('docking.announce.restored', { title }),
    groupFloated: (title: string): string => i18n.t('docking.announce.floated', { title }),
    groupDocked: (title: string): string => i18n.t('docking.announce.docked', { title }),
    closeTab: (title: string): string => i18n.t('docking.close', { title }),
    closeTabPlain: (): string => i18n.t('docking.closePlain'),
  };
}
