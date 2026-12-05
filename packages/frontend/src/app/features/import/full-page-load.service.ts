import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';

/**
 * A full page load of an app path. After an import every root-level service (table densities, date
 * presets, ...) must start fresh, which a router navigation does not do. A wrapper so specs can
 * assert the target instead of reloading the test page.
 */
@Injectable({ providedIn: 'root' })
export class FullPageLoadService {
  private readonly document = inject(DOCUMENT);

  load(path: string): void {
    this.document.location.href = path;
  }
}
