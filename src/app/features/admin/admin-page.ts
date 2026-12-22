import { Component, OnDestroy, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AdminUserPatch, Space, User } from '../../core/models';
import { ConfirmService } from '../../core/confirm.service';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vEmail, vPassword, vRequired } from '../../core/validation';
import { AvatarComponent } from '../../shared/avatar.component';
import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';
import { TopbarComponent } from '../../shared/topbar.component';

interface UserDraft {
  id: string;
  email: string;
  displayName: string;
  password: string;
  isAdmin: boolean;
  allowEmail: boolean;
}

@Component({
  selector: 'app-admin-page',
  imports: [RouterLink, TopbarComponent, AvatarComponent, InfiniteScrollDirective],
  templateUrl: './admin-page.html',
  styleUrl: './admin-page.scss',
})
export class AdminPage implements OnDestroy {
  private api = inject(ApiService);
  private router = inject(Router);
  private toast = inject(ToastService);
  private confirmDialog = inject(ConfirmService);
  readonly auth = inject(AuthService);

  // 账号（游标分页）
  readonly users = signal<User[]>([]);
  readonly userCursor = signal('');
  readonly userHasMore = signal(false);
  readonly userLoading = signal(true);
  readonly userLoadingMore = signal(false);
  readonly userKeyword = signal('');

  // 空间（游标分页）
  readonly spaces = signal<Space[]>([]);
  readonly spaceCursor = signal('');
  readonly spaceHasMore = signal(false);
  readonly spaceLoading = signal(true);
  readonly spaceLoadingMore = signal(false);
  readonly spaceKeyword = signal('');

  // 账号编辑
  readonly showEditor = signal(false);
  readonly draft = signal<UserDraft>({
    id: '',
    email: '',
    displayName: '',
    password: '',
    isAdmin: false,
    allowEmail: true,
  });
  readonly fieldErrors = signal<FieldErrors>({});
  readonly saving = signal(false);
  readonly userActionId = signal('');
  readonly spaceActionId = signal('');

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
      this.userCursor.set('');
      this.userLoading.set(true);
      this.userLoadingMore.set(false);
    } else {
      this.userLoadingMore.set(true);
    }
    this.api
      .listUsers({
        pageSize: 12,
        search: this.userKeyword().trim(),
        cursor: reset ? undefined : this.userCursor(),
      })
      .subscribe({
        next: (res) => {
          this.users.set(reset ? res.items : [...this.users(), ...res.items]);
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

  onUserSearch(value: string): void {
    this.userKeyword.set(value);
    if (this.userTimer) clearTimeout(this.userTimer);
    this.userTimer = setTimeout(() => this.loadUsers(true), 300);
  }

  // ---------- 空间 ----------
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
        pageSize: 12,
        search: this.spaceKeyword().trim(),
        cursor: reset ? undefined : this.spaceCursor(),
      })
      .subscribe({
        next: (res) => {
          this.spaces.set(reset ? res.items : [...this.spaces(), ...res.items]);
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

  closeEditor(): void {
    if (this.saving()) return;
    this.showEditor.set(false);
  }

  openEditor(user?: User): void {
    this.fieldErrors.set({});
    this.draft.set(
      user
        ? {
            id: user.id,
            email: user.email,
            displayName: user.displayName,
            password: '',
            isAdmin: user.isAdmin,
            allowEmail: user.allowEmail !== false,
          }
        : { id: '', email: '', displayName: '', password: '', isAdmin: false, allowEmail: true },
    );
    this.showEditor.set(true);
  }

  saveUser(): void {
    const draft = this.draft();
    const isEdit = !!draft.id;
    const errors = validate({
      // 后端 PATCH /admin/users/{id} 不支持修改邮箱，仅新建时校验
      email: isEdit ? null : vEmail(draft.email),
      displayName: vRequired(draft.displayName, '昵称', 30),
      password: vPassword(draft.password, !isEdit),
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) return;
    if (this.saving()) return;
    this.saving.set(true);
    const request$ = isEdit
      ? this.api.updateUser(draft.id, this.buildPatch(draft))
      : this.api.createUser({
          email: draft.email.trim(),
          password: draft.password,
          displayName: draft.displayName.trim(),
          isAdmin: draft.isAdmin,
        });
    request$.subscribe({
      next: () => {
        this.saving.set(false);
        this.toast.success(isEdit ? '账号已更新' : '账号已创建');
        this.showEditor.set(false);
        this.loadUsers(true);
      },
      error: (err) => {
        this.saving.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  /** 后端 ModifyUserModel 仅支持 displayName / password / allowEmail */
  private buildPatch(draft: UserDraft): AdminUserPatch {
    const patch: AdminUserPatch = {
      displayName: draft.displayName.trim(),
      allowEmail: draft.allowEmail,
    };
    if (draft.password) patch.password = draft.password;
    return patch;
  }

  async removeUser(user: User): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: '停用账号',
      message: `确定停用账号「${user.email}」吗？停用后该用户将无法登录，其共享成员关系也会移除。`,
      confirmText: '停用',
      danger: true,
    });
    if (!ok) return;
    if (this.userActionId()) return;
    const actionId = `remove:${user.id}`;
    this.userActionId.set(actionId);
    this.api.deleteUser(user.id).subscribe({
      next: () => {
        this.userActionId.set('');
        this.toast.success('账号已停用');
        this.loadUsers(true);
      },
      error: (err) => {
        this.userActionId.set('');
        this.toast.error(apiError(err));
      },
    });
  }

  async restoreUser(user: User): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: '恢复账号',
      message: `确定恢复账号「${user.email}」吗？`,
      confirmText: '恢复',
      danger: false,
    });
    if (!ok) return;
    if (this.userActionId()) return;
    this.userActionId.set(`restore:${user.id}`);
    this.api.restoreUser(user.id).subscribe({
      next: () => {
        this.userActionId.set('');
        this.toast.success('账号已恢复');
        this.loadUsers(true);
      },
      error: (err) => {
        this.userActionId.set('');
        this.toast.error(apiError(err));
      },
    });
  }

  async removeSpace(space: Space): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: '删除空间',
      message: `确定将空间「${space.name}」移入废弃空间吗？可在废弃空间恢复。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    if (this.spaceActionId()) return;
    this.spaceActionId.set(space.id);
    this.api.deleteSpace(space.id).subscribe({
      next: () => {
        this.spaceActionId.set('');
        this.toast.success('空间已移入废弃空间');
        this.spaces.update((items) => items.filter((item) => item.id !== space.id));
      },
      error: (err) => {
        this.spaceActionId.set('');
        this.toast.error(apiError(err));
      },
    });
  }

  ngOnDestroy(): void {
    if (this.userTimer) clearTimeout(this.userTimer);
    if (this.spaceTimer) clearTimeout(this.spaceTimer);
  }
}
