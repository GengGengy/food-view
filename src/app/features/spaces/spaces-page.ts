import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { Space } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { TopbarComponent } from '../../shared/topbar.component';
import { FieldErrors, hasErrors, validate, vOptional, vRequired } from '../../core/validation';

@Component({
  selector: 'app-spaces-page',
  imports: [ReactiveFormsModule, TopbarComponent],
  templateUrl: './spaces-page.html',
  styleUrl: './spaces-page.scss',
})
export class SpacesPage {
  private api = inject(ApiService);
  private router = inject(Router);
  readonly auth = inject(AuthService);
  private toast = inject(ToastService);
  private fb = inject(FormBuilder);

  readonly spaces = signal<Space[]>([]);
  readonly loading = signal(true);
  readonly showCreate = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly fieldErrors = signal<FieldErrors>({});
  readonly copyEnabled = signal(false);
  readonly copyFrom = signal('');

  readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(40)]],
    description: [''],
  });

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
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

  open(space: Space): void {
    void this.router.navigate(['/spaces', space.id, 'dishes']);
  }

  remove(space: Space, event: Event): void {
    event.stopPropagation();
    if (space.myRole !== 'OWNER' && !this.auth.user()?.isAdmin) {
      this.toast.error('只有创建人或系统管理员可以删除空间');
      return;
    }
    if (!window.confirm(`确定删除空间「${space.name}」吗？此操作不可恢复。`)) return;
    this.api.deleteSpace(space.id).subscribe({
      next: () => {
        this.toast.success('空间已删除');
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }
}
