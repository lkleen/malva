import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { FailureNoticeComponent } from './core/components/failure-notice/failure-notice.component';
import { ShellComponent } from './core/components/shell/shell.component';
import { BankSyncs } from './features/bank-connections/bank-syncs.service';
import { TanCardComponent } from './features/bank-connections/tan-card/tan-card.component';
import { StatusFooterComponent } from './features/status-footer/status-footer.component';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterOutlet,
    ShellComponent,
    FailureNoticeComponent,
    StatusFooterComponent,
    TanCardComponent,
  ],
})
export class AppComponent {
  protected readonly syncs = inject(BankSyncs);
}
