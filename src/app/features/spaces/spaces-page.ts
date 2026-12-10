import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { Space } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vOptional, vRequired } from '../../core/validation';
import { AvatarComponent } from '../../shared/avatar.component';
import { TopbarComponent } from '../../shared/topbar.component';

import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';
import { SelectComponent, SelectOption } from '../../shared/select.component';

@Component({
  selector: 'app-spaces-page',
  imports: [ReactiveFormsModule, TopbarComponent, AvatarComponent, InfiniteScrollDirective, SelectComponent],
  templateUrl: './spaces-page.html',
  styleUrl: './spaces-page.scss',
})
export class SpacesPage implements OnDestroy {
  private api = inject(ApiService);
  private router = inject(Router);
  private toast = inject(ToastService);
  private fb = inject(FormBuilder);

  readonly spaces = signal<Space[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly hasMore = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly keyword = signal('');
  readonly showCreate = signal(false);
  readonly showEdit = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly fieldErrors = signal<FieldErrors>({});
  readonly copyEnabled = signal(false);
  readonly copyFrom = signal('');
  readonly editDraft = signal<{ id: string; name: string; description: string } | null>(null);

  /** 复制源空间下拉需要完整列表，不受列表分页影响 */
  readonly copySpaces = signal<Space[]>([]);

  readonly spaceOptions = computed<SelectOption[]>(() => {
    const source = this.copySpaces().length ? this.copySpaces() : this.spaces();
    return source.map((space) => ({
      value: space.id,
      label: space.name,
      hint: space.myRole === 'OWNER' ? '我创建的' : '共享给我',
    }));
  });
  private searchTimer?: ReturnType<typeof setTimeout>;

  readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(40)]],
    description: [''],
  });

  constructor() {
    this.load();
    this.api.listSpaces({ page: 1, pageSize: 200 }).subscribe({
      next: (res) => this.copySpaces.set(res.items),
      error: () => {},
    });
  }

  load(reset = true): void {
    if (reset) {
      this.page.set(1);
      this.loading.set(true);
    } else {
      this.loadingMore.set(true);
    }
    this.api.listSpaces({ page: this.page(), pageSize: 12, search: this.keyword().trim() }).subscribe({
      next: (res) => {
        this.spaces.set(reset ? res.items : [...this.spaces(), ...res.items]);
        this.total.set(res.total);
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
    this.page.update((p) => p + 1);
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
      ...(this.copyEnabled() ? { copyFrom: vRequired(this.copyFrom(), '源空间') } : {}),
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) {
      this.error.set('请检查表单中标红的字段');
      return;
    }
    this.busy.set(true);
    const copyFromSpaceId = this.copyEnabled() ? this.copyFrom() || undefined : undefined;
    this.api.createSpace({ name: name.trim(), description: description.trim(), copyFromSpaceId }).subscribe({
      next: (space) => {
        this.busy.set(false);
        this.showCreate.set(false);
        this.form.reset();
        this.copyEnabled.set(false);
        this.copyFrom.set('');
        this.toast.success(copyFromSpaceId ? '空间已创建并复制源空间数据' : '空间已创建');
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

  /** 只有当前空间的创建人可以编辑/删除（系统管理员也不能操作他人空间） */
  canEdit(space: Space): boolean {
    return space.myRole === 'OWNER';
  }

  remove(space: Space, event: Event): void {
    event.stopPropagation();
    if (!this.canEdit(space)) {
      this.toast.error('只有空间创建人可以删除空间');
      return;
    }
    if (!window.confirm(`确定删除空间「${space.name}」吗？删除后可在「我的 → 废弃空间」恢复。`)) return;
    this.api.deleteSpace(space.id).subscribe({
      next: () => {
        this.toast.success('空间已移入废弃空间，可随时恢复');
        this.spaces.update((items) => items.filter((item) => item.id !== space.id));
        this.total.update((t) => Math.max(0, t - 1));
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }
}
