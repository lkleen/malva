import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';
import {
  ApplicationConfig,
  ErrorHandler,
  effect,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import {
  provideRouter,
  withNavigationErrorHandler,
  withRouterConfig,
  type NavigationError,
} from '@angular/router';
import Aura from '@primeuix/themes/aura';
import { PrimeNG, providePrimeNG } from 'primeng/config';
import { routes } from './app.routes';
import { LoggingErrorHandler } from './core/errors/logging-error-handler';
import { accessInterceptor } from './core/interceptors/access.interceptor';
import { traceInterceptor } from './core/interceptors/trace.interceptor';
import { FailureNoticeService } from './core/services/failure-notice.service';
import { TableDensityService } from './core/services/table-density.service';
import { TranslationService } from './core/services/translation.service';
import { USER_DATA_GATE, userDataReady } from './core/services/user-data-gate';
import { primengTranslation } from './core/utils/primeng-translation';

// `en` ships with Angular; `de` is needed for the locale-aware number pipes (see LocaleService).
registerLocaleData(localeDe);

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(
      routes,
      // A failed guard or code download leaves the page empty, so it must be said. The handler is
      // the one place for it: the navigation promise resolves instead of rejecting a second time.
      withNavigationErrorHandler((failed: NavigationError): void =>
        inject(FailureNoticeService).navigationFailed(failed.error),
      ),
      withRouterConfig({ resolveNavigationPromiseOnError: true }),
    ),
    // The trace interceptor comes last on purpose (closest to the backend, see there).
    provideHttpClient(withFetch(), withInterceptors([accessInterceptor, traceInterceptor])),
    // Errors outside Angular's own calls (RxJS subscribers, promises) reach the handler only this way.
    provideBrowserGlobalErrorListeners(),
    { provide: ErrorHandler, useClass: LoggingErrorHandler },
    providePrimeNG({
      // `.dark-mode` (not the default `'system'`, which reads prefers-color-scheme) keeps the
      // dark axis under ThemeService's control across all five theme identities; `cssLayer` lets
      // app CSS outrank PrimeNG's own rules without specificity hacks.
      theme: { preset: Aura, options: { darkModeSelector: '.dark-mode', cssLayer: true } },
    }),
    // Keeps PrimeNG's own strings (filter menus, paginator ARIA text) in the active locale. This
    // is app-wide state, not a component's, so it's wired here rather than in a component: the
    // initializer runs once in the root injector's injection context, and the `effect()` it
    // creates there lives for the app's lifetime, re-running `primengTranslation()` — which reads
    // the locale internally via `TranslationService.t()` — on every later locale switch.
    provideAppInitializer(() => {
      const primeng = inject(PrimeNG);
      const i18n = inject(TranslationService);
      effect(() => primeng.setTranslation(primengTranslation(i18n)));
    }),
    // Per-user settings are only asked for once the user may read them.
    { provide: USER_DATA_GATE, useFactory: userDataReady },
    // Instantiates TableDensityService at startup, so the per-view densities are loaded before
    // the first table renders instead of switching from Normal once a page injects the service.
    provideAppInitializer(() => {
      inject(TableDensityService);
    }),
  ],
};
