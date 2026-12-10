import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { MessageService } from '../../core/message.service';
import { AdminUserPatch, MessageScope, Space, User, UserDirectoryItem } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vEmail, vOptional, vPassword, vRequired } from '../../core/validation';
import { AvatarComponent } from '../../shared/avatar.component';
import { SelectComponent, SelectOption } from '../../shared/select.component';
import { TopbarComponent } from '../../shared/topbar.component';

interface UserDraft {
  id: string;
  email: string;
  displayName: string;
  password: string;
  isAdmin: boolean;
}

import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';

@Component({
  selector: 'app-admin-page',
  imports: [RouterLink, TopbarComponent, AvatarComponent, InfiniteScrollDirective, SelectComponent],
  templateUrl: './admin-page.html',
  styleUrl: './admin-page.scss',
})
export class AdminPage implements OnDestroy {
  private api = inject(ApiService);
  private router = inject(Router);
  private toast = inject(ToastService);
  private messages = inject(MessageService);
  readonly auth = inject(AuthService);

  // 账号
  readonly users = signal<User[]>([]);
  readonly userTotal = signal(0);
  readonly userPage = signal(1);
  readonly userHasMore = signal(false);
  readonly userLoading = signal(true);
  readonly userKeyword = signal('');

  // 空间
  readonly spaces = signal<Space[]>([]);
  readonly spaceTotal = signal(0);
  readonly spacePage = signal(1);
  readonly spaceHasMore = signal(false);
  readonly spaceLoading = signal(true);
  readonly spaceKeyword = signal('');

  // 账号编辑
  readonly showEditor = signal(false);
  readonly draft = signal<UserDraft>({ id: '', email: '', displayName: '', password: '', isAdmin: false });
  readonly fieldErrors = signal<FieldErrors>({});

  // 发布消息
  readonly showMessage = signal(false);
  readonly msgScope = signal<MessageScope>('GLOBAL');
  readonly msgSpaceId = signal('');
  readonly msgUserIds = signal<string[]>([]);
  readonly msgTitle = signal('');
  readonly msgBody = signal('');
  readonly msgLink = signal('');
  readonly msgErrors = signal<FieldErrors>({});
  readonly directory = signal<UserDirectoryItem[]>([]);
  readonly msgBusy = signal(false);

  readonly msgScopeOptions: SelectOption[] = [
    { value: 'GLOBAL', label: '全局（所有用户，默认）' },
    { value: 'SPACE', label: '指定空间' },
    { value: 'USER', label: '指定用户' },
  ];

  readonly msgSpaceOptions = computed<SelectOption[]>(() =>
    this.spaces().map((space) => ({ value: space.id, label: space.name })),
  );

  private userTimer?: ReturnType<typeof setTimeout>;
  private spaceTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    if (!this.auth.user()?.isAdmin) {
      this.toast.error('需要系统管理员权限');
      void this.router.navigate(['/spaces']);
      return;
    }
    this.loadUsers(true);
    this.loadSpaces(true);
  }

  // ---------- 账号 ----------
  loadUsers(reset = true): void {
    if (reset) {
      this.userPage.set(1);
      this.userLoading.set(true);
    }
    this.api.listUsers({ page: this.userPage(), pageSize: 12, search: this.userKeyword().trim() }).subscribe({
      next: (res) => {
        this.users.set(reset ? res.items : [...this.users(), ...res.items]);
        this.userTotal.set(res.total);
        this.userHasMore.set(res.hasMore);
        this.userLoading.set(false);
      },
      error: (err) => {
        this.toast.error(apiError(err));
        this.userLoading.set(false);
      },
    });
  }

  loadMoreUsers(): void {
    if (!this.userHasMore()) return;
    this.userPage.update((p) => p + 1);
    this.loadUsers(false);
  }

  onUserSearch(value: string): void {
    this.userKeyword.set(value);
    if (this.userTimer) clearTimeout(this.userTimer);
    this.userTimer = setTimeout(() => this.loadUsers(true), 300);
  }

  // ---------- 空间 ----------
  loadSpaces(reset = true): void {
    if (reset) {
      this.spacePage.set(1);
      this.spaceLoading.set(true);
    }
    this.api.listSpaces({ page: this.spacePage(), pageSize: 12, search: this.spaceKeyword().trim() }).subscribe({
      next: (res) => {
        this.spaces.set(reset ? res.items : [...this.spaces(), ...res.items]);
        this.spaceTotal.set(res.total);
        this.spaceHasMore.set(res.hasMore);
        this.spaceLoading.set(false);
      },
      error: (err) => {
        this.toast.error(apiError(err));
        this.spaceLoading.set(false);
      },
    });
  }

  loadMoreSpaces(): void {
    if (!this.spaceHasMore()) return;
    this.spacePage.update((p) => p + 1);
    this.loadSpaces(false);
  }

  onSpaceSearch(value: string): void {
    this.spaceKeyword.set(value);
    if (this.spaceTimer) clearTimeout(this.spaceTimer);
    this.spaceTimer = setTimeout(() => this.loadSpaces(true), 300);
  }

  clearError(field: string): void {
    this.fieldErrors.update((errors) => {
      if (!errors[field]) return errors;
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }

  openEditor(user?: User): void {
    this.fieldErrors.set({});
    this.draft.set(
      user
        ? { id: user.id, email: user.email, displayName: user.displayName, password: '', isAdmin: user.isAdmin }
        : { id: '', email: '', displayName: '', password: '', isAdmin: false },
    );
    this.showEditor.set(true);
  }

  saveUser(): void {
    const draft = this.draft();
    const errors = validate({
      email: vEmail(draft.email),
      displayName: vRequired(draft.displayName, '昵称', 30),
      password: vPassword(draft.password, !draft.id),
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) return;
    const request$ = draft.id
      ? this.api.updateUser(draft.id, this.buildPatch(draft))
      : this.api.createUser({
          email: draft.email.trim(),
          password: draft.password,
          displayName: draft.displayName.trim(),
          isAdmin: draft.isAdmin,
        });
    request$.subscribe({
      next: () => {
        this.toast.success(draft.id ? '账号已更新' : '账号已创建');
        this.showEditor.set(false);
        this.loadUsers(true);
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  private buildPatch(draft: UserDraft): AdminUserPatch {
    const patch: AdminUserPatch = {
      email: draft.email,
      displayName: draft.displayName,
      isAdmin: draft.isAdmin,
    };
    if (draft.password) patch.password = draft.password;
    return patch;
  }

  removeUser(user: User): void {
    if (!window.confirm(`确定删除账号「${user.email}」吗？该用户的共享成员关系也会移除。`)) return;
    this.api.deleteUser(user.id).subscribe({
      next: () => {
        this.toast.success('账号已删除');
        this.loadUsers(true);
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  removeSpace(space: Space): void {
    if (!window.confirm(`确定将空间「${space.name}」移入废弃空间吗？可在废弃空间恢复。`)) return;
    this.api.deleteSpace(space.id).subscribe({
      next: () => {
        this.toast.success('空间已移入废弃空间');
        this.loadSpaces(true);
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  // ---------- 发布消息 ----------
  openMessage(): void {
    this.msgScope.set('GLOBAL');
    this.msgSpaceId.set('');
    this.msgUserIds.set([]);
    this.msgTitle.set('');
    this.msgBody.set('');
    this.msgLink.set('');
    this.msgErrors.set({});
    this.showMessage.set(true);
    this.api.listDirectory({ page: 1, pageSize: 200 }).subscribe({ next: (res) => this.directory.set(res.items), error: () => {} });
    this.api.listSpaces({ page: 1, pageSize: 200 }).subscribe({ next: (res) => this.spaces.set(res.items), error: () => {} });
  }

  toggleMsgUser(id: string, checked: boolean): void {
    this.msgUserIds.update((ids) => (checked ? [...ids, id] : ids.filter((item) => item !== id)));
  }

  sendMessage(): void {
    const link = this.msgLink().trim();
    const linkError = link && !/^(https?:\/\/|\/)/.test(link) ? '链接需以 / 或 http(s):// 开头' : vOptional(link, '跳转链接', 300);
    const errors = validate({
      title: vRequired(this.msgTitle(), '消息标题', 60),
      body: vOptional(this.msgBody(), '消息内容', 500),
      link: linkError,
      spaceId: this.msgScope() === 'SPACE' ? vRequired(this.msgSpaceId(), '目标空间') : null,
      userIds: this.msgScope() === 'USER' && !this.msgUserIds().length ? '请选择接收用户' : null,
    });
    this.msgErrors.set(errors);
    if (hasErrors(errors)) return;
    this.msgBusy.set(true);
    this.messages
      .create({
        scope: this.msgScope(),
        spaceId: this.msgScope() === 'SPACE' ? this.msgSpaceId() : undefined,
        userIds: this.msgScope() === 'USER' ? this.msgUserIds() : this.msgScope() === 'SPACE' && this.msgUserIds().length ? this.msgUserIds() : undefined,
        title: this.msgTitle().trim(),
        body: this.msgBody().trim(),
        link: link || undefined,
      })
      .subscribe({
        next: () => {
          this.msgBusy.set(false);
          this.showMessage.set(false);
          this.toast.success('消息已发布');
          this.messages.refreshUnread();
        },
        error: (err) => {
          this.msgBusy.set(false);
          this.toast.error(apiError(err));
        },
      });
  }

  ngOnDestroy(): void {
    if (this.userTimer) clearTimeout(this.userTimer);
    if (this.spaceTimer) clearTimeout(this.spaceTimer);
  }
}
