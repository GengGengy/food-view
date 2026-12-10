import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AdminUserPatch, Space, User } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vEmail, vPassword, vRequired } from '../../core/validation';
import { TopbarComponent } from '../../shared/topbar.component';

interface UserDraft {
  id: string;
  email: string;
  displayName: string;
  password: string;
  isAdmin: boolean;
}

@Component({
  selector: 'app-admin-page',
  imports: [RouterLink, TopbarComponent],
  templateUrl: './admin-page.html',
  styleUrl: './admin-page.scss',
})
export class AdminPage {
  private api = inject(ApiService);
  private router = inject(Router);
  private toast = inject(ToastService);
  readonly auth = inject(AuthService);

  readonly users = signal<User[]>([]);
  readonly spaces = signal<Space[]>([]);
  readonly loading = signal(true);
  readonly showEditor = signal(false);
  readonly draft = signal<UserDraft>({ id: '', email: '', displayName: '', password: '', isAdmin: false });
  readonly fieldErrors = signal<FieldErrors>({});

  constructor() {
    if (!this.auth.user()?.isAdmin) {
      this.toast.error('需要系统管理员权限');
      void this.router.navigate(['/spaces']);
      return;
    }
    this.load();
  }

  load(): void {
    this.api.listUsers().subscribe({
      next: (users) => this.users.set(users),
      error: (err) => this.toast.error(apiError(err)),
    });
    this.api.listSpaces().subscribe({
      next: (spaces) => {
        this.spaces.set(spaces);
        this.loading.set(false);
      },
      error: (err) => {
        this.toast.error(apiError(err));
        this.loading.set(false);
      },
    });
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
      // 新建账号必须设密码；编辑时留空表示不修改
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
        this.load();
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
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  removeSpace(space: Space): void {
    if (!window.confirm(`确定删除空间「${space.name}」及其所有内容吗？`)) return;
    this.api.deleteSpace(space.id).subscribe({
      next: () => {
        this.toast.success('空间已删除');
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  ownerEmail(ownerId: string): string {
    return this.users().find((user) => user.id === ownerId)?.email ?? ownerId;
  }
}
