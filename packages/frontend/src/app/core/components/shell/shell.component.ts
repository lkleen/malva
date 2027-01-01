import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs/operators';
import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import { FocusTrap, FocusTrapFactory } from '@angular/cdk/a11y';
import { MeService } from '../../services/me.service';
import { LocaleService } from '../../services/locale.service';
import { TranslationService } from '../../services/translation.service';
import { DarkModeToggleComponent } from '../dark-mode-toggle/dark-mode-toggle.component';
import { UserMenuComponent } from '../user-menu/user-menu.component';
import { LogoComponent } from '../../../shared/components/logo/logo.component';
import { NavIconComponent } from './nav-icon/nav-icon.component';
import { ShellDrawerComponent, type NavLink } from './shell-drawer/shell-drawer.component';

type ShellMode = 'rail' | 'mobile';

/**
 * App shell with responsive navigation: a rail of labelled icons (≥768px),
 * and top bar + drawer (<768px). Uses container-driven layout via ResizeObserver to detect
 * available width — no media queries in component code.
 */
@Component({
  selector: 'app-shell',
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    RouterLinkActive,
    DarkModeToggleComponent,
    UserMenuComponent,
    LogoComponent,
    NavIconComponent,
  ],
})
export class ShellComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly me = inject(MeService);
  protected readonly locale = inject(LocaleService).locale;

  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly overlay = inject(Overlay);
  private readonly focusTrapFactory = inject(FocusTrapFactory);

  protected readonly shellContainer = viewChild<ElementRef<HTMLElement>>('shellContainer');

  /**
   * Detected layout mode based on the shell container's measured width via ResizeObserver.
   * Starts at null to avoid flashing the wrong mode before first measurement.
   */
  protected readonly mode = signal<ShellMode | null>(null);

  /** A bank connection waits for a PIN or a TAN. */
  readonly banksNeedUser = input<boolean>(false);

  private readonly allLinks: readonly NavLink[] = [
    { path: 'overview', labelKey: 'nav.overview', icon: 'overview' },
    {
      path: 'bank-connections',
      labelKey: 'nav.banks',
      icon: 'banks',
      attention: { labelKey: 'nav.banksNeedUser', active: this.banksNeedUser },
    },
    { path: 'accounts', labelKey: 'nav.accounts', icon: 'accounts' },
    { path: 'transactions', labelKey: 'nav.transactions', icon: 'transactions' },
    { path: 'categories', labelKey: 'nav.categories', icon: 'categories' },
    { path: 'settings', labelKey: 'nav.settings', icon: 'settings' },
  ];
  /** None for a user who can only open the access page: every link would lead back to it. */
  protected readonly navLinks = computed<readonly NavLink[]>(() =>
    this.me.navigable() ? this.allLinks : [],
  );

  protected readonly drawerOpen = signal(false);
  private overlayRef: OverlayRef | null = null;
  private drawerFocusTrap: FocusTrap | null = null;
  private menuButton: HTMLElement | null = null;

  protected readonly menuButtonLabel = computed<string>(() =>
    this.i18n.t(this.drawerOpen() ? 'shell.menu.close' : 'shell.menu.open'),
  );

  constructor() {
    // The route guards load it first; this covers pages that do not pass a guard.
    this.me.load().subscribe({ error: () => undefined });

    afterNextRender(() => {
      this.setupResizeObserver();
    });

    // Close drawer on navigation
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        if (this.drawerOpen()) {
          this.closeDrawer();
        }
      });
  }

  private setupResizeObserver(): void {
    const container = this.shellContainer()?.nativeElement;
    if (!container) return;

    // Measure once synchronously to avoid initial flash
    this.measureMode(container);

    const observer = new ResizeObserver(() => {
      this.measureMode(container);
    });

    observer.observe(container);
    this.destroyRef.onDestroy(() => observer.disconnect());
  }

  private measureMode(container: HTMLElement): void {
    const width = container.clientWidth;
    let detectedMode: ShellMode = 'mobile';

    if (width >= 768) detectedMode = 'rail';

    if (this.mode() !== detectedMode) {
      this.mode.set(detectedMode);
      // If switching away from mobile while drawer is open, close it
      if (detectedMode !== 'mobile' && this.drawerOpen()) {
        this.closeDrawer();
      }
    }
  }

  protected toggleDrawer(buttonEl: HTMLElement): void {
    if (this.drawerOpen()) {
      this.closeDrawer();
    } else {
      this.openDrawer(buttonEl);
    }
  }

  private openDrawer(buttonEl: HTMLElement): void {
    this.menuButton = buttonEl;

    const positionStrategy = this.overlay
      .position()
      .global()
      .left('0')
      .top('0')
      .width('100%')
      .height('100%');

    this.overlayRef = this.overlay.create({
      positionStrategy,
      hasBackdrop: true,
      backdropClass: 'shell-drawer-backdrop',
      panelClass: 'shell-drawer-panel',
    });

    const drawerPortal = new ComponentPortal(ShellDrawerComponent);
    const componentRef = this.overlayRef.attach(drawerPortal);

    // Pass nav links to drawer component via input
    componentRef.setInput('navLinks', this.navLinks());

    this.drawerFocusTrap = this.focusTrapFactory.create(
      componentRef.location.nativeElement.parentElement!,
    );
    this.drawerFocusTrap.focusInitialElementWhenReady();

    this.drawerOpen.set(true);

    // Close on backdrop click
    this.overlayRef.backdropClick().subscribe(() => this.closeDrawer());

    // Close on Escape
    this.overlayRef.keydownEvents().subscribe((event) => {
      if (event.key === 'Escape') {
        this.closeDrawer();
      }
    });
  }

  private closeDrawer(): void {
    if (this.overlayRef) {
      this.drawerFocusTrap?.destroy();
      this.overlayRef.dispose();
      this.overlayRef = null;
      this.drawerFocusTrap = null;
    }

    this.drawerOpen.set(false);

    // Return focus to menu button
    if (this.menuButton) {
      this.menuButton.focus();
      this.menuButton = null;
    }
  }
}
