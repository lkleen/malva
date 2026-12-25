import { DOCUMENT, Injectable, inject } from '@angular/core';

/** The bundle `dockview` in `angular.json`. */
const STYLESHEET = 'dockview.css';

/**
 * Loads dockview's stylesheet when the first docked view opens. It is built as its own file, because
 * the initial bundle has no room for it.
 */
@Injectable({ providedIn: 'root' })
export class DockingStylesheet {
  private readonly document = inject(DOCUMENT);
  private loading: Promise<void> | null = null;

  /** Resolves once the styles apply; rejects when they cannot be loaded, and then tries again. */
  load(): Promise<void> {
    this.loading ??= new Promise<void>((resolve: () => void, reject: (cause: Error) => void) => {
      const link: HTMLLinkElement = this.document.createElement('link');
      link.rel = 'stylesheet';
      link.href = new URL(STYLESHEET, this.document.baseURI).href;
      const fail = (): void => {
        link.remove();
        this.loading = null;
        reject(new Error(`Could not load ${STYLESHEET}`));
      };
      link.addEventListener('error', fail);
      link.addEventListener('load', (): void => {
        // For a missing file the server answers with the app's page, which counts as loaded.
        if (link.sheet === null || link.sheet.cssRules.length === 0) fail();
        else resolve();
      });
      // First, so that the app's own styles win over it.
      this.document.head.prepend(link);
    });
    return this.loading;
  }
}
