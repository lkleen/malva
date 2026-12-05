import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TranslationKey } from '../../../models/translation.model';
import { MeService } from '../../../services/me.service';
import { LocaleService } from '../../../services/locale.service';
import { TranslationService } from '../../../services/translation.service';
import { LogoComponent } from '../../../../shared/components/logo/logo.component';
import { NavIconComponent, type NavIconName } from '../nav-icon/nav-icon.component';

export interface NavLink {
  path: string;
  labelKey: TranslationKey;
  icon: NavIconName;
}

/**
 * Drawer content component rendered inside the CDK overlay. Injects its own dependencies
 * and receives only the nav links as input.
 */
@Component({
  selector: 'app-shell-drawer',
  templateUrl: './shell-drawer.component.html',
  styleUrl: './shell-drawer.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, LogoComponent, NavIconComponent],
})
export class ShellDrawerComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly me = inject(MeService);
  protected readonly locale = inject(LocaleService).locale;

  readonly navLinks = input.required<readonly NavLink[]>();
}
