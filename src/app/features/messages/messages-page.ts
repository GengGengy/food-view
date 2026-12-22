import { Component, OnDestroy, inject, computed, signal } from '@angular/core';
import { Router } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AppMessage, SendMessageRequest, Space, UserDirectoryItem } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vNonEmpty, vOptional, vRequired } from '../../core/validation';
import { AvatarComponent } from '../../shared/avatar.component';
import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';
import { TopbarComponent } from '../../shared/topbar.component';

type ReadFilter = 'all' | 'unread' | 'read';
type SendMode = 'all' | 'spaces' | 'users';

@Component({
  selector: 'app-messages-page',
  imports: [TopbarComponent, AvatarComponent, InfiniteScrollDirective],
  templateUrl: './messages-page.html',
  styleUrl: './messages-page.scss',
})
export class MessagesPage implements OnDestroy {
  private api = inject(ApiService);
  private router = inject(Router);
  private toast = inject(ToastService);
  readonly auth = inject(AuthService);

  // ---------- 消息列表 ----------
  readonly messages = signal<AppMessage[]>([]);
  readonly cursor = signal('');
  readonly hasMore = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly readFilter = signal<ReadFilter>('all');
  readonly unreadCount = signal(0);
  readonly markingAll = signal(false);
  readonly readingId = signal('');

  // ---------- 管理员发送消息 ----------
  readonly showComposer = signal(false);
  readonly sendMode = signal<SendMode>('all');
  readonly composeTitle = signal('');
  readonly composeBody = signal('');
  readonly composeLink = signal('');
  readonly composeLinkExpireMinutes = signal(1440);
  readonly composeErrors = signal<FieldErrors>({});
  readonly sending = signal(false);
  readonly hasComposeLink = computed(() => this.composeLink().trim().length > 0);
  readonly linkDurations = [
    { label: '1 小时', value: 60 },
    { label: '6 小时', value: 360 },
    { label: '1 天', value: 1440 },
    { label: '3 天', value: 4320 },
    { label: '7 天', value: 10080 },
    { label: '30 天', value: 43200 },
  ];

  // 空间多选
  readonly spaceKeyword = signal('');
  readonly spaceOptions = signal<Space[]>([]);
  readonly selectedSpaces = signal<Space[]>([]);
  readonly spaceCursor = signal('');
  readonly spaceHasMore = signal(false);
  readonly spaceLoading = signal(false);
  readonly spaceLoadingMore = signal(false);
  readonly selectedSpaceIds = computed(() => new Set(this.selectedSpaces().map((s) => s.id)));

  // 人员多选
  readonly userKeyword = signal('');
  readonly userOptions = signal<UserDirectoryItem[]>([]);
  readonly selectedUsers = signal<UserDirectoryItem[]>([]);
  readonly userCursor = signal('');
  readonly userHasMore = signal(false);
  readonly userLoading = signal(false);
  readonly userLoadingMore = signal(false);
  readonly selectedUserIds = computed(() => new Set(this.selectedUsers().map((u) => u.id)));

  private spaceTimer?: ReturnType<typeof setTimeout>;
  private userTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    this.loadUnread();
    this.load(true);
  }

  // ---------- 列表加载 ----------
  load(reset = true): void {
    if (reset) {
      this.cursor.set('');
      this.loading.set(true);
      this.loadingMore.set(false);
    } else {
      this.loadingMore.set(true);
    }
    const filter = this.readFilter();
    this.api
      .listMessages({
        pageSize: 20,
        read: filter === 'all' ? undefined : filter === 'read',
        cursor: reset ? undefined : this.cursor(),
      })
      .subscribe({
        next: (res) => {
          this.messages.set(reset ? res.items : [...this.messages(), ...res.items]);
          this.cursor.set(res.cursor);
          this.hasMore.set(res.hasMore);
          this.loading.set(false);
          this.loadingMore.set(false);
        },
        error: (err) => {
          this.toast.error(apiError(err));
          this.loading.set(false);
          this.loadingMore.set(false);
        },
      });
  }

  loadMore(): void {
    if (!this.hasMore() || this.loading() || this.loadingMore()) return;
    this.load(false);
  }

  loadUnread(): void {
    if (!this.auth.user()) return;
    this.api.getUnreadMessageCount().subscribe({
      next: (count) => this.unreadCount.set(count),
      error: () => {},
    });
  }

  selectFilter(filter: ReadFilter): void {
    if (this.readFilter() === filter) return;
    this.readFilter.set(filter);
    this.load(true);
  }

  // ---------- 消息点击 / 已读 ----------
  isLinkExpired(message: AppMessage): boolean {
    if (!message.link) return false;
    if (message.linkExpired) return true;
    if (!message.linkExpiresAt) return false;
    const expireAt = new Date(message.linkExpiresAt).getTime();
    return !Number.isNaN(expireAt) && expireAt <= Date.now();
  }

  openMessage(message: AppMessage): void {
    const link = (message.link ?? '').trim();
    const expired = this.isLinkExpired(message);
    if (!message.readAt) {
      if (this.readingId()) return;
      this.readingId.set(message.id);
      this.api.readMessages([message.id]).subscribe({
        next: (updated) => {
          this.readingId.set('');
          if (this.readFilter() === 'unread') {
            this.load(true);
          } else {
            this.applyUpdated(updated);
            const now = new Date().toISOString();
            this.messages.update((list) =>
              list.map((item) => (item.id === message.id && !item.readAt ? { ...item, readAt: now } : item)),
            );
          }
          this.loadUnread();
          this.go(link, expired);
        },
        error: (err) => {
          this.readingId.set('');
          this.toast.error(apiError(err));
          this.go(link, expired);
        },
      });
      return;
    }
    this.go(link, expired);
  }

  markAllRead(): void {
    if (this.unreadCount() === 0 || this.markingAll()) return;
    this.markingAll.set(true);
    this.api.readAllMessages().subscribe({
      next: (updated) => {
        this.markingAll.set(false);
        this.unreadCount.set(0);
        this.toast.success(updated.length ? `已将 ${updated.length} 条消息标为已读` : '没有未读消息');
        if (this.readFilter() !== 'all') {
          this.load(true);
        } else {
          const now = new Date().toISOString();
          const updatedIds = new Set(updated.map((item) => item.id));
          this.messages.update((list) =>
            list.map((item) => (updatedIds.has(item.id) && !item.readAt ? { ...item, readAt: now } : item)),
          );
        }
      },
      error: (err) => {
        this.markingAll.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  private applyUpdated(updated: AppMessage[]): void {
    if (!updated.length) return;
    const map = new Map(updated.map((item) => [item.id, item]));
    this.messages.update((list) => list.map((item) => map.get(item.id) ?? item));
  }

  private go(link: string, expired = false): void {
    if (!link) return;
    if (expired) {
      this.toast.info('该消息链接已过期');
      return;
    }
    if (/^https?:\/\//i.test(link)) {
      window.open(link, '_blank', 'noopener,noreferrer');
      return;
    }
    if (link.startsWith('/')) {
      void this.router.navigateByUrl(link);
      return;
    }
    void this.router.navigateByUrl(`/${link}`);
  }

  formatTime(value?: string | null): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }

  // ---------- 发送消息弹窗 ----------
  openComposer(): void {
    if (!this.auth.user()?.isAdmin) return;
    this.composeErrors.set({});
    this.composeTitle.set('');
    this.composeBody.set('');
    this.composeLink.set('');
    this.composeLinkExpireMinutes.set(1440);
    this.sendMode.set('all');
    this.resetSpacePicker();
    this.resetUserPicker();
    this.showComposer.set(true);
  }

  closeComposer(): void {
    if (this.sending()) return;
    this.showComposer.set(false);
  }

  setMode(mode: SendMode): void {
    if (this.sending() || this.sendMode() === mode) return;
    this.sendMode.set(mode);
    this.clearComposeError('recipients');
    if (mode === 'spaces' && this.spaceOptions().length === 0 && !this.spaceLoading()) {
      this.loadSpaces(true);
    }
    if (mode === 'users' && this.userOptions().length === 0 && !this.userLoading()) {
      this.loadUsers(true);
    }
  }

  clearComposeError(field: string): void {
    this.composeErrors.update((errors) => {
      if (!errors[field]) return errors;
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }

  // ---------- 空间多选 ----------
  private resetSpacePicker(): void {
    this.spaceKeyword.set('');
    this.spaceOptions.set([]);
    this.selectedSpaces.set([]);
    this.spaceCursor.set('');
    this.spaceHasMore.set(false);
    this.spaceLoading.set(false);
    this.spaceLoadingMore.set(false);
  }

  onSpaceKeyword(value: string): void {
    this.spaceKeyword.set(value);
    this.clearComposeError('recipients');
    if (this.spaceTimer) clearTimeout(this.spaceTimer);
    this.spaceTimer = setTimeout(() => this.loadSpaces(true), 300);
  }

  loadSpaces(reset = true): void {
    if (reset) {
      this.spaceCursor.set('');
      this.spaceLoading.set(true);
      this.spaceLoadingMore.set(false);
    } else {
      this.spaceLoadingMore.set(true);
    }
    this.api
      .listSpaces({
        pageSize: 30,
        search: this.spaceKeyword().trim(),
        cursor: reset ? undefined : this.spaceCursor(),
      })
      .subscribe({
        next: (res) => {
          this.spaceOptions.set(reset ? res.items : [...this.spaceOptions(), ...res.items]);
          this.spaceCursor.set(res.cursor);
          this.spaceHasMore.set(res.hasMore);
          this.spaceLoading.set(false);
          this.spaceLoadingMore.set(false);
        },
        error: (err) => {
          this.toast.error(apiError(err));
          this.spaceLoading.set(false);
          this.spaceLoadingMore.set(false);
        },
      });
  }

  loadMoreSpaces(): void {
    if (!this.spaceHasMore() || this.spaceLoading() || this.spaceLoadingMore()) return;
    this.loadSpaces(false);
  }

  onSpaceListScroll(event: Event): void {
    const el = event.target as HTMLElement;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 24) this.loadMoreSpaces();
  }

  toggleSpace(space: Space): void {
    this.clearComposeError('recipients');
    this.selectedSpaces.update((list) =>
      list.some((item) => item.id === space.id) ? list.filter((item) => item.id !== space.id) : [...list, space],
    );
  }

  removeSelectedSpace(id: string): void {
    this.selectedSpaces.update((list) => list.filter((item) => item.id !== id));
  }

  // ---------- 人员多选 ----------
  private resetUserPicker(): void {
    this.userKeyword.set('');
    this.userOptions.set([]);
    this.selectedUsers.set([]);
    this.userCursor.set('');
    this.userHasMore.set(false);
    this.userLoading.set(false);
    this.userLoadingMore.set(false);
  }

  onUserKeyword(value: string): void {
    this.userKeyword.set(value);
    this.clearComposeError('recipients');
    if (this.userTimer) clearTimeout(this.userTimer);
    this.userTimer = setTimeout(() => this.loadUsers(true), 300);
  }

  loadUsers(reset = true): void {
    if (reset) {
      this.userCursor.set('');
      this.userLoading.set(true);
      this.userLoadingMore.set(false);
    } else {
      this.userLoadingMore.set(true);
    }
    this.api
      .listDirectory({
        pageSize: 30,
        search: this.userKeyword().trim(),
        cursor: reset ? undefined : this.userCursor(),
      })
      .subscribe({
        next: (res) => {
          this.userOptions.set(reset ? res.items : [...this.userOptions(), ...res.items]);
          this.userCursor.set(res.cursor);
          this.userHasMore.set(res.hasMore);
          this.userLoading.set(false);
          this.userLoadingMore.set(false);
        },
        error: (err) => {
          this.toast.error(apiError(err));
          this.userLoading.set(false);
          this.userLoadingMore.set(false);
        },
      });
  }

  loadMoreUsers(): void {
    if (!this.userHasMore() || this.userLoading() || this.userLoadingMore()) return;
    this.loadUsers(false);
  }

  onUserListScroll(event: Event): void {
    const el = event.target as HTMLElement;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 24) this.loadMoreUsers();
  }

  toggleUser(user: UserDirectoryItem): void {
    this.clearComposeError('recipients');
    this.selectedUsers.update((list) =>
      list.some((item) => item.id === user.id) ? list.filter((item) => item.id !== user.id) : [...list, user],
    );
  }

  removeSelectedUser(id: string): void {
    this.selectedUsers.update((list) => list.filter((item) => item.id !== id));
  }

  // ---------- 发送 ----------
  onComposeLink(value: string): void {
    this.composeLink.set(value);
    this.clearComposeError('link');
    this.clearComposeError('linkExpireMinutes');
  }

  private validateLink(link: string): string | null {
    if (!link) return null;
    if (link.length > 500) return '跳转链接不能超过 500 个字符';
    if (!link.startsWith('/') && !/^https?:\/\//i.test(link)) return '跳转链接需以 / 或 http(s):// 开头';
    return null;
  }

  private validateLinkExpire(minutes: number): string | null {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 43200) return '请选择链接有效期（1 分钟至 30 天）';
    return null;
  }

  sendMessage(): void {
    if (this.sending()) return;
    const mode = this.sendMode();
    const title = this.composeTitle().trim();
    const body = this.composeBody().trim();
    const link = this.composeLink().trim();
    const linkExpireMinutes = link ? this.composeLinkExpireMinutes() : null;

    const errors = validate({
      title: vRequired(title, '消息标题', 100),
      body: vOptional(body, '消息内容', 2000),
      link: this.validateLink(link),
      linkExpireMinutes: link ? this.validateLinkExpire(linkExpireMinutes!) : null,
      recipients:
        mode === 'spaces'
          ? vNonEmpty(this.selectedSpaces(), '空间')
          : mode === 'users'
            ? vNonEmpty(this.selectedUsers(), '接收人')
            : null,
    });
    this.composeErrors.set(errors);
    if (hasErrors(errors)) return;

    const payload: SendMessageRequest = {
      allUser: mode === 'all',
      title,
      body,
      link,
    };
    if (link && linkExpireMinutes) payload.linkExpireMinutes = linkExpireMinutes;
    if (mode === 'spaces') payload.spaceIds = this.selectedSpaces().map((item) => item.id);
    if (mode === 'users') payload.userIds = this.selectedUsers().map((item) => item.id);

    this.sending.set(true);
    this.api.sendMessage(payload).subscribe({
      next: (created) => {
        this.sending.set(false);
        this.showComposer.set(false);
        this.toast.success(`消息已发送给 ${created.length} 位用户`);
        this.loadUnread();
        this.load(true);
      },
      error: (err) => {
        this.sending.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  ngOnDestroy(): void {
    if (this.spaceTimer) clearTimeout(this.spaceTimer);
    if (this.userTimer) clearTimeout(this.userTimer);
  }
}
