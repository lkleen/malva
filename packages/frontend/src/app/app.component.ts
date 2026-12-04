import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ShellComponent } from './core/components/shell/shell.component';
import { SyncBannerComponent } from './features/sync/sync-banner/sync-banner.component';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, ShellComponent, SyncBannerComponent],
})
export class AppComponent {}
