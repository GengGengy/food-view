import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { SpaceInvitation } from '../../core/models';
import { ConfirmService } from '../../core/confirm.service';
import { ToastService } from '../../core/toast.service';
import { AvatarComponent } from '../../shared/avatar.component';
import { TopbarComponent } from '../../shared/topbar.component';

@Component({
  selector: 'app-invite-page',
  imports: [TopbarComponent, AvatarComponent, RouterLink],
  templateUrl: './invite-page.html',
  styleUrl: './invite-page.scss',
})
export class InvitePage implements OnInit {
  private api = inject(ApiService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toast = inject(ToastService);
  private confirmDialog = inject(ConfirmService);

  readonly token = signal('');
  /** 传给后端的邀请链接（后端归一化后 SHA-256 哈希查 Redis） */
  readonly link = computed(() => {
    const token = this.token();
    return token ? `/invitations/${token}` : '';
  });
  readonly invitation = signal<SpaceInvitation | null>(null);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly acting = signal(false);
  readonly rejected = signal(false);

  ngOnInit(): void {
    const token = this.route.snapshot.paramMap.get('token') ?? '';
    this.token.set(token);
    this.load();
  }

  load(): void {
    if (!this.link()) {
      this.loading.set(false);
      this.error.set('邀请链接无效');
      return;
    }
    this.loading.set(true);
    this.error.set('');
    this.api.validateInvitation(this.link()).subscribe({
      next: (invitation) => {
        this.invitation.set(invitation);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(apiError(err));
      },
    });
  }

  accept(): void {
    if (this.acting() || !this.invitation()) return;
    this.acting.set(true);
    this.api.acceptInvitation(this.link()).subscribe({
      next: (result) => {
        this.acting.set(false);
        this.toast.success(`已加入空间「${result.spaceName}」`);
        void this.router.navigate(['/spaces', result.spaceId]);
      },
      error: (err) => {
        this.acting.set(false);
        const message = apiError(err);
        this.error.set(message);
        this.toast.error(message);
      },
    });
  }

  async reject(): Promise<void> {
    const invitation = this.invitation();
    if (!invitation || this.acting()) return;
    const ok = await this.confirmDialog.confirm({
      title: '拒绝邀请',
      message: `确定拒绝加入空间「${invitation.spaceName}」吗？拒绝后本次邀请链接将立即失效。`,
      confirmText: '拒绝邀请',
      danger: true,
    });
    if (!ok) return;
    this.acting.set(true);
    this.api.rejectInvitation(this.link()).subscribe({
      next: (result) => {
        this.acting.set(false);
        this.rejected.set(true);
        this.toast.info(`已拒绝加入「${result.spaceName}」`);
      },
      error: (err) => {
        this.acting.set(false);
        const message = apiError(err);
        this.error.set(message);
        this.toast.error(message);
      },
    });
  }

  formatTime(value: string): string {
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
}
