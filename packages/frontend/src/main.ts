import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { AppComponent } from './app/app.component';

bootstrapApplication(AppComponent, appConfig).catch((err: unknown): void => {
  // eslint-disable-next-line no-console -- bootstrap failed: there is no injector, so no logger
  console.error(err);
  const message: HTMLElement | null = document.getElementById('start-failed');
  if (message === null) throw new Error('index.html has no #start-failed');
  message.hidden = false;
});
