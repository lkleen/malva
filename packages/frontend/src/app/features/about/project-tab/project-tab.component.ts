import { NgOptimizedImage } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import type { TranslationKey } from '../../../core/models/translation.model';
import { TranslationService } from '../../../core/services/translation.service';
import { ExternalLinkComponent } from '../external-link/external-link.component';

interface DeploymentTarget {
  readonly labelKey: TranslationKey;
  /** Product names, the same in every language. */
  readonly products: string;
}

/** About tab: who makes Malva, what it is built for and where it comes from. */
@Component({
  selector: 'app-project-tab',
  templateUrl: './project-tab.component.html',
  styleUrl: './project-tab.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgOptimizedImage, ExternalLinkComponent],
})
export class ProjectTabComponent {
  protected readonly i18n: TranslationService = inject(TranslationService);

  protected readonly targets: readonly DeploymentTarget[] = [
    { labelKey: 'about.targets.ownServer', products: 'Docker Compose, Kubernetes' },
    {
      labelKey: 'about.targets.cloud',
      products: 'AWS Fargate, Azure Container Apps, Google Cloud Run',
    },
    { labelKey: 'about.targets.computer', products: 'Windows, macOS, Linux' },
  ];
}
