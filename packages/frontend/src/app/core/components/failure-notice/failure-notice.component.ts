import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { TemplatePortal } from '@angular/cdk/portal';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  TemplateRef,
  ViewContainerRef,
  effect,
  inject,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { FailureNoticeService, type FailureNotice } from '../../services/failure-notice.service';
import { TranslationService } from '../../services/translation.service';

/**
 * Shows the app-wide failure message at the top of the window until it is dismissed or another page
 * opens. An overlay of its own, opened anew for every failure, so it is above an open dialog.
 */
@Component({
  selector: 'app-failure-notice',
  templateUrl: './failure-notice.component.html',
  styleUrl: './failure-notice.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TraceIdComponent],
})
export class FailureNoticeComponent {
  protected readonly i18n: TranslationService = inject(TranslationService);
  protected readonly failures: FailureNoticeService = inject(FailureNoticeService);
  private readonly overlay: Overlay = inject(Overlay);
  private readonly viewContainer: ViewContainerRef = inject(ViewContainerRef);
  private readonly template = viewChild.required<TemplateRef<unknown>>('notice');
  private overlayRef: OverlayRef | null = null;

  constructor() {
    effect((): void => {
      const notice: FailureNotice | null = this.failures.notice();
      const template: TemplateRef<unknown> = this.template();
      untracked((): void => {
        this.close();
        if (notice !== null) this.open(template);
      });
    });
    inject(Router)
      .events.pipe(
        filter((event: unknown): boolean => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe((): void => this.failures.dismiss());
    inject(DestroyRef).onDestroy((): void => this.close());
  }

  private open(template: TemplateRef<unknown>): void {
    this.overlayRef = this.overlay.create({
      positionStrategy: this.overlay.position().global().centerHorizontally().top('1rem'),
      maxWidth: 'calc(100vw - 2rem)',
    });
    this.overlayRef.attach(new TemplatePortal<unknown>(template, this.viewContainer));
  }

  private close(): void {
    this.overlayRef?.dispose();
    this.overlayRef = null;
  }
}
