import { Component, OnDestroy, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { AvatarComponent } from './avatar.component';

/** 全站统一顶栏：图标返回首页；页面标题显示在图标右侧；消息未读数轮询、我的、退出。 */
@Component({
  selector: 'app-topbar',
  imports: [RouterLink, AvatarComponent],
  templateUrl: './topbar.component.html',
  styleUrl: './topbar.component.scss',
})
export class TopbarComponent implements OnDestroy {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  /** 页面标题；首页传空字符串（不显示标题/描述） */
  readonly title = input('');
  /** 返回路径；非空时在标题左侧显示返回按钮 */
  readonly back = input('');
  readonly showAdminLink = input(true);

  readonly unreadCount = signal(0);
  private unreadTimer?: ReturnType<typeof setInterval>;

  constructor() {
    this.refreshUnread();
    // 每 5 秒轮询一次未读消息数量
    this.unreadTimer = setInterval(() => this.refreshUnread(), 5000);
  }

  private refreshUnread(): void {
    if (!this.auth.user()) return;
    this.api.getUnreadMessageCount().subscribe({
      next: (count) => this.unreadCount.set(count),
      error: () => {},
    });
  }

  ngOnDestroy(): void {
    if (this.unreadTimer) clearInterval(this.unreadTimer);
  }
}
