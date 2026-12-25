import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { FailureNoticeComponent } from './core/components/failure-notice/failure-notice.component';
import { ShellComponent } from './core/components/shell/shell.component';
import { StatusFooterComponent } from './features/status-footer/status-footer.component';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, ShellComponent, FailureNoticeComponent, StatusFooterComponent],
})
export class AppComponent {}
