import { Component, OnDestroy, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { Space } from '../../core/models';
import { ConfirmService } from '../../core/confirm.service';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vOptional, vRequired } from '../../core/validation';
import { AvatarComponent } from '../../shared/avatar.component';
import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';
import { TopbarComponent } from '../../shared/topbar.component';

@Component({
  selector: 'app-spaces-page',
  imports: [ReactiveFormsModule, TopbarComponent, AvatarComponent, InfiniteScrollDirective],
  templateUrl: './spaces-page.html',
  styleUrl: './spaces-page.scss',
})
export class SpacesPage implements OnDestroy {
  private api = inject(ApiService);
  private router = inject(Router);
  private toast = inject(ToastService);
  private confirmDialog = inject(ConfirmService);
  private fb = inject(FormBuilder);
  readonly auth = inject(AuthService);

  readonly spaces = signal<Space[]>([]);
  readonly cursor = signal('');
  readonly hasMore = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly keyword = signal('');
  readonly showCreate = signal(false);
  readonly showEdit = signal(false);
  readonly busy = signal(false);
  readonly removingId = signal('');
  readonly error = signal('');
  readonly fieldErrors = signal<FieldErrors>({});
  readonly editDraft = signal<{ id: string; name: string; description: string } | null>(null);
  private searchTimer?: ReturnType<typeof setTimeout>;

  readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(40)]],
    description: [''],
  });

  constructor() {
    this.load(true);
  }

  /** 后端使用游标分页：返回 { data, cursor }，重置时清空游标，加载更多时带上次返回的 cursor */
  load(reset = true): void {
    if (reset) {
      this.cursor.set('');
      this.loading.set(true);
    } else {
      this.loadingMore.set(true);
    }
    this.api
      .listSpaces({
        pageSize: 12,
        search: this.keyword().trim(),
        cursor: reset ? undefined : this.cursor(),
      })
      .subscribe({
        next: (res) => {
          this.spaces.set(reset ? res.items : [...this.spaces(), ...res.items]);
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
    if (!this.hasMore() || this.loadingMore()) return;
    this.load(false);
  }

  onSearch(value: string): void {
    this.keyword.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(true), 300);
  }

  clearError(field: string): void {
    this.error.set('');
    this.fieldErrors.update((errors) => {
      if (!errors[field]) return errors;
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }

  create(): void {
    this.error.set('');
    const { name, description } = this.form.getRawValue();
    const errors = validate({
      name: vRequired(name, '空间名称', 40),
      description: vOptional(description, '描述', 200),
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) {
      this.error.set('请检查表单中标红的字段');
      return;
    }
    this.busy.set(true);
    this.api.createSpace({ name: name.trim(), description: description.trim() }).subscribe({
      next: (space) => {
        this.busy.set(false);
        this.showCreate.set(false);
        this.form.reset();
        this.toast.success('空间已创建');
        void this.router.navigate(['/spaces', space.id, 'dishes']);
      },
      error: (err) => {
        this.busy.set(false);
        this.error.set(apiError(err));
      },
    });
  }

  openEdit(space: Space, event: Event): void {
    event.stopPropagation();
    this.fieldErrors.set({});
    this.editDraft.set({ id: space.id, name: space.name, description: space.description });
    this.showEdit.set(true);
  }

  saveEdit(): void {
    const draft = this.editDraft();
    if (!draft) return;
    const errors = validate({
      name: vRequired(draft.name, '空间名称', 40),
      description: vOptional(draft.description, '描述', 200),
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) return;
    this.busy.set(true);
    this.api.updateSpace(draft.id, { name: draft.name.trim(), description: draft.description.trim() }).subscribe({
      next: (space) => {
        this.busy.set(false);
        this.showEdit.set(false);
        this.spaces.update((items) => items.map((item) => (item.id === space.id ? space : item)));
        this.toast.success('空间已更新');
      },
      error: (err) => {
        this.busy.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  open(space: Space): void {
    void this.router.navigate(['/spaces', space.id, 'dishes']);
  }

  /** 后端返回 canManage：OWNER 或系统管理员可编辑/删除空间 */
  canEdit(space: Space): boolean {
    return space.myRole === 'OWNER';
  }

  async remove(space: Space, event: Event): Promise<void> {
    event.stopPropagation();
    if (!this.canEdit(space)) {
      this.toast.error('没有权限删除该空间');
      return;
    }
    const ok = await this.confirmDialog.confirm({
      title: '删除空间',
      message: `确定删除空间「${space.name}」吗？删除后可在「我的 → 废弃空间」恢复。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    if (this.removingId()) return;
    this.removingId.set(space.id);
    this.api.deleteSpace(space.id).subscribe({
      next: () => {
        this.removingId.set('');
        this.toast.success('空间已移入废弃空间，可随时恢复');
        this.spaces.update((items) => items.filter((item) => item.id !== space.id));
      },
      error: (err) => {
        this.removingId.set('');
        this.toast.error(apiError(err));
      },
    });
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }
}
