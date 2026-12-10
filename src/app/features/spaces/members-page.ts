import { Component, inject, signal } from '@angular/core';
import { apiError, ApiService } from '../../core/api.service';
import { SpaceMember } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vEmail, vOptional } from '../../core/validation';
import { SpaceContext } from '../space-context.service';

@Component({
  selector: 'app-members-page',
  imports: [],
  templateUrl: './members-page.html',
  styleUrl: './members-page.scss',
})
export class MembersPage {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  readonly ctx = inject(SpaceContext);

  readonly members = signal<SpaceMember[]>([]);
  readonly email = signal('');
  readonly canView = signal(true);
  readonly canManage = signal(false);
  readonly note = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly fieldErrors = signal<FieldErrors>({});

  constructor() {
    this.load();
  }

  load(): void {
    this.api.listMembers(this.ctx.spaceId()).subscribe({
      next: (members) => this.members.set(members),
      error: (err) => this.toast.error(apiError(err)),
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

  add(): void {
    this.error.set('');
    const emailValue = this.email().trim().toLowerCase();
    let emailErr = vEmail(emailValue, '成员邮箱');
    if (!emailErr && this.members().some((m) => m.email.toLowerCase() === emailValue)) {
      emailErr = '该成员已在空间中';
    }
    const errors = validate({
      email: emailErr,
      note: vOptional(this.note(), '备注', 100),
      permissions: !this.canView() && !this.canManage() ? '至少勾选浏览或配置权限' : null,
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) {
      this.error.set('请检查表单中标红的字段');
      return;
    }
    this.busy.set(true);
    this.api
      .addMember(this.ctx.spaceId(), emailValue, this.canView(), this.canManage(), this.note().trim())
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.email.set('');
          this.note.set('');
          this.canManage.set(false);
          this.toast.success('成员已添加');
          this.load();
        },
        error: (err) => {
          this.busy.set(false);
          this.error.set(apiError(err));
        },
      });
  }

  update(member: SpaceMember, field: 'canView' | 'canManage', checked: boolean): void {
    const view = field === 'canView' ? checked : member.canView;
    const manage = field === 'canManage' ? checked : member.canManage;
    this.api.updateMember(this.ctx.spaceId(), member.id, view, manage, member.note ?? '').subscribe({
      next: () => {
        this.toast.success('权限已更新');
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  updateNote(member: SpaceMember, value: string): void {
    this.api
      .updateMember(this.ctx.spaceId(), member.id, member.canView, member.canManage, value)
      .subscribe({
        next: () => {
          this.toast.success('备注已保存');
          this.load();
        },
        error: (err) => this.toast.error(apiError(err)),
      });
  }

  remove(member: SpaceMember): void {
    if (!window.confirm(`确定移除成员 ${member.email} 吗？`)) return;
    this.api.removeMember(this.ctx.spaceId(), member.id).subscribe({
      next: () => {
        this.toast.success('成员已移除');
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }
}
