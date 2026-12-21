import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { AppComponent } from './app/app.component';

bootstrapApplication(AppComponent, appConfig).catch((err: unknown) =>
  // eslint-disable-next-line no-console -- no DI before bootstrap
  console.error(err),
);
