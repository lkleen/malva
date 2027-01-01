import type { Params } from '@angular/router';

/** The page's path below the locale. */
export const BANK_CONNECTIONS_PATH = 'bank-connections';

/** The panel's id in the layout of the bank connections page; also names it in links. */
export const SYNC_PANEL_ID = 'sync';

/** The query parameters of a link to the page that chooses a connection and shows its sync. */
export function connectionLink(id: number): Params {
  return { connection: id, panel: SYNC_PANEL_ID };
}
