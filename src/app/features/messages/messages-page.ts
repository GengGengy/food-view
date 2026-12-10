import { Component, OnDestroy, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AppMessage } from '../../core/models';
import { MessageService } from '../../core/message.service';
import { ToastService } from '../../core/toast.service';
import { TopbarComponent } from '../../shared/topbar.component';

import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';

@Component({
  selector: 'app-messages-page',
  imports: [TopbarComponent, InfiniteScrollDirective],
  templateUrl: './messages-page.html',
  styleUrl: './messages-page.scss',
})
export class MessagesPage implements OnDestroy {
  private api = inject(ApiService);
  private service = inject(MessageService);
  private toast = inject(ToastService);
  private router = inject(Router);
  readonly auth = inject(AuthService);

  readonly messages = signal<AppMessage[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly hasMore = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly keyword = signal('');
  private searchTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    this.load(true);
  }

  load(reset = true): void {
    if (reset) {
      this.page.set(1);
      this.loading.set(true);
    } else {
      this.loadingMore.set(true);
    }
    this.service.list(this.page(), 20, this.keyword().trim()).subscribe({
      next: (res) => {
        this.messages.set(reset ? res.items : [...this.messages(), ...res.items]);
        this.total.set(res.total);
        this.hasMore.set(res.hasMore);
        this.loading.set(false);
        this.loadingMore.set(false);
        this.service.refreshUnread();
      },
      error: (err) => {
        this.toast.error(apiError(err));
        this.loading.set(false);
        this.loadingMore.set(false);
      },
    });
  }

  loadMore(): void {
    if (!this.hasMore() || this.loadingMore()) return;
    this.page.update((p) => p + 1);
    this.load(false);
  }

  onSearch(value: string): void {
    this.keyword.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(true), 300);
  }

  isUnread(message: AppMessage, userId: string): boolean {
    return !message.readBy.includes(userId);
  }

  /**
   * 解析消息链接：
   * - http(s) 外链原样返回；
   * - 兼容历史邀请链接 /vote/{voteId}?token=...，统一改写成站内详情 /spaces/{spaceId}/votes/{voteId}；
   * - 其余站内路径原样返回。
   */
  messageHref(message: AppMessage): string {
    const link = (message.link ?? '').trim();
    if (!link) return '';
    if (/^https?:\/\//i.test(link)) return link;
    const legacy = /^\/vote\/([^/?#]+)/.exec(link);
    if (legacy && message.spaceId) return `/spaces/${message.spaceId}/votes/${legacy[1]}`;
    return link;
  }

  /** 点击消息：先标记已读，有绑定链接则整卡跳转到该页面 */
  openMessage(message: AppMessage, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    const userId = this.auth.user()?.id ?? '';
    if (userId && !message.readBy.includes(userId)) {
      this.api.markMessageRead(message.id).subscribe({
        next: () => {
          this.messages.update((items) =>
            items.map((m) => (m.id === message.id ? { ...m, readBy: [...m.readBy, userId] } : m)),
          );
          this.service.refreshUnread();
        },
      });
    }
    const href = this.messageHref(message);
    if (!href) return;
    if (/^https?:\/\//i.test(href)) {
      // 管理员可发布外链消息
      window.location.assign(href);
      return;
    }
    this.router.navigateByUrl(href).catch(() => {
      this.toast.error('消息链接无效，无法跳转');
    });
  }

  markAll(userId: string): void {
    this.service.markAllRead();
    this.messages.update((items) => items.map((m) => (m.readBy.includes(userId) ? m : { ...m, readBy: [...m.readBy, userId] })));
    this.toast.success('已全部标记为已读');
  }

  scopeLabel(message: AppMessage): string {
    if (message.scope === 'GLOBAL') return '全局';
    if (message.scope === 'SPACE') return message.spaceName ? `空间 · ${message.spaceName}` : '空间';
    return '我的';
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }
}
