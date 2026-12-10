import { Component, effect, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth.service';
import { MessageService } from './core/message.service';
import { ToastService } from './core/toast.service';

@Component({
  imports: [RouterOutlet],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  protected readonly toast = inject(ToastService);
  private auth = inject(AuthService);
  private messages = inject(MessageService);

  constructor() {
    // 登录后每 5 秒轮询未读消息数；登出后停止
    effect(() => {
      if (this.auth.isLoggedIn()) this.messages.startPolling();
      else this.messages.stopPolling();
    });
  }
}
