import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { FailureNoticeComponent } from './core/components/failure-notice/failure-notice.component';
import { ShellComponent } from './core/components/shell/shell.component';
import { BankSyncs } from './features/bank-connections/bank-syncs.service';
import { StatusFooterComponent } from './features/status-footer/status-footer.component';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, ShellComponent, FailureNoticeComponent, StatusFooterComponent],
})
export class AppComponent {
  protected readonly syncs = inject(BankSyncs);
}
