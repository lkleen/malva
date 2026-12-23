import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  Router,
  RouterOutlet,
  provideRouter,
  withNavigationErrorHandler,
  withRouterConfig,
  type NavigationError,
} from '@angular/router';
import { throwError } from 'rxjs';
import { TRACE_ID_A, failedRequest } from '../../utils/testing/traced-response';
import { FailureNoticeService } from '../../services/failure-notice.service';
import { FailureNoticeComponent } from './failure-notice.component';

@Component({ template: 'fine' })
class PageComponent {}

@Component({
  imports: [RouterOutlet, FailureNoticeComponent],
  template: '<router-outlet /><app-failure-notice />',
})
class HostComponent {}

describe('FailureNoticeComponent', () => {
  let failure: HttpErrorResponse;

  beforeEach(() => {
    failure = failedRequest(TRACE_ID_A);
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            { path: 'en/ok', component: PageComponent },
            {
              path: 'en/broken',
              canMatch: [() => throwError(() => failure)],
              component: PageComponent,
            },
          ],
          withNavigationErrorHandler((failed: NavigationError): void =>
            inject(FailureNoticeService).navigationFailed(failed.error),
          ),
          withRouterConfig({ resolveNavigationPromiseOnError: true }),
        ),
      ],
    });
  });

  function notice(): string | null {
    return document.querySelector('.failure-notice')?.textContent ?? null;
  }

  async function navigate(url: string): Promise<void> {
    await TestBed.inject(Router).navigateByUrl(url);
    TestBed.tick();
  }

  it('says that a page could not be opened, until another page opens', async () => {
    TestBed.createComponent(HostComponent);
    TestBed.tick();
    expect(notice()).toBeNull();

    await navigate('/en/broken');
    expect(notice()).toContain('This page could not be opened.');
    expect(notice()).toContain(TRACE_ID_A);

    await navigate('/en/ok');
    expect(notice()).toBeNull();
  });

  it('names the reason for a server that does not answer and a refused account', async () => {
    TestBed.createComponent(HostComponent);
    failure = new HttpErrorResponse({ status: 0 });
    await navigate('/en/broken');
    expect(notice()).toContain('The Malva server did not answer');

    failure = new HttpErrorResponse({ status: 403 });
    await navigate('/en/broken');
    expect(notice()).toContain('not on the list of allowed users');
  });

  it('closes when dismissed', async () => {
    TestBed.createComponent(HostComponent);
    await navigate('/en/broken');
    document.querySelector<HTMLButtonElement>('.failure-notice__dismiss')?.click();
    TestBed.tick();
    expect(notice()).toBeNull();
  });
});
