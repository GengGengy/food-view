import { Injectable, inject, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService } from './api.service';
import { AppMessage, CreateMessageRequest } from './models';

/** 站内消息状态：未读数在顶栏与消息页之间共享 */
@Injectable({ providedIn: 'root' })
export class MessageService {
  private api = inject(ApiService);
  readonly unread = signal(0);
  private timer?: ReturnType<typeof setInterval>;

  /** 登录后每 5 秒刷新一次未读数；重复调用不会创建多个定时器 */
  startPolling(intervalMs = 5000): void {
    this.refreshUnread();
    if (this.timer) return;
    this.timer = setInterval(() => this.refreshUnread(), intervalMs);
  }

  stopPolling(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    this.unread.set(0);
  }

  refreshUnread(): void {
    this.api.unreadCount().subscribe({
      next: (count) => this.unread.set(count),
      error: () => this.unread.set(0),
    });
  }

  list(page: number, pageSize = 20, search = ''): Observable<{ items: AppMessage[]; total: number; hasMore: boolean }> {
    return this.api.listMessages({ page, pageSize, search });
  }

  markRead(id: string): void {
    this.api.markMessageRead(id).subscribe({ next: () => this.refreshUnread() });
  }

  markAllRead(): void {
    this.api.markAllMessagesRead().subscribe({ next: () => this.refreshUnread() });
  }

  create(body: CreateMessageRequest): Observable<AppMessage[]> {
    return this.api.createMessage(body);
  }
}
