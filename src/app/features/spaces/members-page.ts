import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { apiError, ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { SpaceMember, UserDirectoryItem } from '../../core/models';
import { ConfirmService } from '../../core/confirm.service';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vOptional } from '../../core/validation';
import { AvatarComponent } from '../../shared/avatar.component';
import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';
import { SpaceContext } from '../space-context.service';

@Component({
  selector: 'app-members-page',
  imports: [AvatarComponent, InfiniteScrollDirective],
  templateUrl: './members-page.html',
  styleUrl: './members-page.scss',
})
export class MembersPage implements OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private confirmDialog = inject(ConfirmService);
  readonly auth = inject(AuthService);
  readonly ctx = inject(SpaceContext);

  readonly members = signal<SpaceMember[]>([]);
  readonly memberCursor = signal('');
  readonly hasMore = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly keyword = signal('');

  // 添加成员（邀请制：先发消息邀请，受邀人接受后才加入）
  readonly showAdd = signal(false);
  readonly directory = signal<UserDirectoryItem[]>([]);
  readonly dirCursor = signal('');
  readonly dirHasMore = signal(false);
  readonly dirLoading = signal(false);
  readonly dirKeyword = signal('');
  readonly dirOpen = signal(false);
  readonly pickedUsers = signal<UserDirectoryItem[]>([]);
  readonly busy = signal(false);
  readonly fieldErrors = signal<FieldErrors>({});
  readonly inviteExpireMinutes = signal(1440);
  readonly inviteDurations = [
    { label: '1 小时', value: 60 },
    { label: '6 小时', value: 360 },
    { label: '1 天', value: 1440 },
    { label: '3 天', value: 4320 },
    { label: '7 天', value: 10080 },
    { label: '30 天', value: 43200 },
  ];
  private readonly combo = viewChild<ElementRef<HTMLElement>>('combo');

  // 编辑别名（空间内成员均可，不能给自己设置）
  readonly editingNote = signal<SpaceMember | null>(null);
  readonly editNote = signal('');

  // 编辑权限（仅管理员）
  readonly editingPermission = signal<SpaceMember | null>(null);
  readonly editCanManage = signal(false);
  readonly removingId = signal('');

  readonly pickedIds = computed(() => this.pickedUsers().map((u) => u.id));

  private searchTimer?: ReturnType<typeof setTimeout>;
  private dirTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    this.load(true);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as Node | null;
    const combo = this.combo()?.nativeElement;
    if (this.dirOpen() && combo && target && !combo.contains(target)) {
      this.dirOpen.set(false);
    }
  }

  load(reset = true): void {
    if (reset) {
      this.memberCursor.set('');
      this.loading.set(true);
    } else {
      this.loadingMore.set(true);
    }
    this.api
      .listMembers(this.ctx.spaceId(), {
        pageSize: 10,
        search: this.keyword().trim(),
        cursor: reset ? undefined : this.memberCursor(),
      })
      .subscribe({
        next: (res) => {
          this.members.set(reset ? res.items : [...this.members(), ...res.items]);
          this.memberCursor.set(res.cursor);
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

  // ---------- 邀请成员 ----------
  openAdd(): void {
    this.fieldErrors.set({});
    this.pickedUsers.set([]);
    this.dirKeyword.set('');
    this.dirCursor.set('');
    this.inviteExpireMinutes.set(1440);
    this.directory.set([]);
    this.dirHasMore.set(false);
    this.dirOpen.set(false);
    this.showAdd.set(true);
  }

  openDirectory(): void {
    this.dirOpen.set(true);
  }

  closeDirectory(): void {
    this.dirOpen.set(false);
  }

  /** 搜索框文字变化后才查询；空关键字不请求、不展示默认成员 */
  onDirInput(value: string): void {
    this.dirKeyword.set(value);
    this.dirOpen.set(true);
    if (this.dirTimer) clearTimeout(this.dirTimer);
    if (!value.trim()) {
      this.directory.set([]);
      this.dirHasMore.set(false);
      this.dirLoading.set(false);
      return;
    }
    this.dirTimer = setTimeout(() => this.loadDirectory(true), 250);
  }

  loadDirectory(reset = true): void {
    const keyword = this.dirKeyword().trim();
    if (!keyword) {
      this.directory.set([]);
      this.dirHasMore.set(false);
      this.dirLoading.set(false);
      return;
    }
    if (reset) {
      this.dirCursor.set('');
      this.dirLoading.set(true);
    }
    this.api
      .listDirectory({
        pageSize: 10,
        search: keyword,
        cursor: reset ? undefined : this.dirCursor(),
      })
      .subscribe({
        next: (res) => {
          const takenIds = new Set(this.members().map((m) => m.userId).filter(Boolean));
          const takenEmails = new Set(this.members().map((m) => m.email.toLowerCase()));
          const picked = new Set(this.pickedIds());
          const items = res.items.filter(
            (u) => !takenIds.has(u.id) && !takenEmails.has(u.email.toLowerCase()) && !picked.has(u.id),
          );
          this.directory.set(reset ? items : [...this.directory(), ...items]);
          this.dirCursor.set(res.cursor);
          this.dirHasMore.set(res.hasMore);
          this.dirLoading.set(false);
        },
        error: (err) => {
          this.toast.error(apiError(err));
          this.dirLoading.set(false);
        },
      });
  }

  loadMoreDirectory(): void {
    if (!this.dirHasMore() || this.dirLoading()) return;
    this.loadDirectory(false);
  }

  /** 用户下拉滚到底部时自动加载下一页 */
  onDirScroll(event: Event): void {
    const el = event.target as HTMLElement;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 24) this.loadMoreDirectory();
  }

  isPicked(id: string): boolean {
    return this.pickedIds().includes(id);
  }

  toggleUser(user: UserDirectoryItem): void {
    this.fieldErrors.set({});
    if (this.isPicked(user.id)) {
      this.pickedUsers.update((list) => list.filter((u) => u.id !== user.id));
      return;
    }
    this.pickedUsers.update((list) => [...list, user]);
    // 选中后收起下拉并清空关键字，避免遮挡弹窗底部保存按钮；再次点击输入框可继续选择
    if (this.dirTimer) clearTimeout(this.dirTimer);
    this.dirOpen.set(false);
    this.dirKeyword.set('');
    this.directory.set([]);
    this.dirHasMore.set(false);
    this.dirLoading.set(false);
  }

  removePicked(id: string): void {
    this.pickedUsers.update((list) => list.filter((u) => u.id !== id));
  }

  confirmAdd(): void {
    const expireMinutes = this.inviteExpireMinutes();
    const errors = validate({
      userIds: this.pickedUsers().length ? null : '请选择要邀请的用户',
      expireMinutes: expireMinutes >= 1 && expireMinutes <= 43200 ? null : '请选择有效的邀请有效期',
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) return;
    this.busy.set(true);
    const ids = this.pickedIds();
    let pending = ids.length;
    let failed = 0;
    ids.forEach((id) => {
      this.api.inviteMember(this.ctx.spaceId(), id, expireMinutes).subscribe({
        next: () => {
          pending -= 1;
          if (pending === 0) this.finishAdd(failed, ids.length);
        },
        error: (err) => {
          failed += 1;
          pending -= 1;
          this.toast.error(apiError(err));
          if (pending === 0) this.finishAdd(failed, ids.length);
        },
      });
    });
  }

  private finishAdd(failed: number, total: number): void {
    this.busy.set(false);
    if (failed > 0) return;
    this.showAdd.set(false);
    this.pickedUsers.set([]);
    this.toast.success(`已发送 ${total} 份邀请，等待对方接受后加入空间`);
  }

  // ---------- 编辑别名 ----------
  openNoteEdit(member: SpaceMember): void {
    if (this.isSelf(member)) return;
    this.editingNote.set(member);
    this.editNote.set(member.note ?? '');
  }

  saveNote(): void {
    const member = this.editingNote();
    if (!member) return;
    const noteError = vOptional(this.editNote(), '别名', 20);
    if (noteError) {
      this.toast.error(noteError);
      return;
    }
    this.busy.set(true);
    this.api.updateMemberNote(this.ctx.spaceId(), member.id, this.editNote().trim()).subscribe({
      next: (updated) => {
        this.busy.set(false);
        this.editingNote.set(null);
        this.replaceMember(updated);
        this.toast.success('别名已更新');
      },
      error: (err) => {
        this.busy.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  /** 展示名称：原始名称（别名） */
  memberNameWithAlias(member: SpaceMember): string {
    const base = member.displayName || member.email;
    return member.note ? `${base}（${member.note}）` : base;
  }

  // ---------- 编辑权限（仅管理员） ----------
  openPermissionEdit(member: SpaceMember): void {
    this.editingPermission.set(member);
    this.editCanManage.set(member.canManage);
  }

  savePermission(): void {
    const member = this.editingPermission();
    if (!member) return;
    this.busy.set(true);
    this.api.updateMemberPermission(this.ctx.spaceId(), member.id, this.editCanManage()).subscribe({
      next: (updated) => {
        this.busy.set(false);
        this.editingPermission.set(null);
        this.replaceMember(updated);
        this.toast.success('权限已更新');
      },
      error: (err) => {
        this.busy.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  private replaceMember(updated: SpaceMember): void {
    this.members.update((items) => items.map((m) => (m.id === updated.id ? updated : m)));
  }

  async remove(member: SpaceMember): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: '移除成员',
      message: `确定将 ${this.memberNameWithAlias(member)} 移出空间吗？移除后该成员将无法访问此空间。`,
      confirmText: '移除',
      danger: true,
    });
    if (!ok) return;
    if (this.removingId()) return;
    this.removingId.set(member.id);
    this.api.removeMember(this.ctx.spaceId(), member.id).subscribe({
      next: () => {
        this.removingId.set('');
        this.toast.success('成员已移除');
        this.members.update((items) => items.filter((m) => m.id !== member.id));
      },
      error: (err) => {
        this.removingId.set('');
        this.toast.error(apiError(err));
      },
    });
  }

  /** 后端把 canManage 直接映射为 OWNER 角色；这里按实际接口处理 */
  canManageMembers(): boolean {
    return this.ctx.canManage() || this.ctx.isOwner() || !!this.ctx.space()?.isAdminView;
  }

  /** 仅管理员可调整权限/移除成员；创建人和自己不显示入口（后端同样会校验） */
  canEditPermission(member: SpaceMember): boolean {
    return this.canManageMembers() && !this.isSelf(member) && !this.isCreator(member);
  }

  isSelf(member: SpaceMember): boolean {
    const email = this.auth.user()?.email;
    return !!email && member.email.toLowerCase() === email.toLowerCase();
  }

  /** 创建人取自空间数据 creatorId，与"是否可管理空间"的 OWNER 角色无关 */
  isCreator(member: SpaceMember): boolean {
    const space = this.ctx.space();
    if (!space) return false;
    if (member.userId && space.ownerId) {
      return member.userId.toLowerCase() === space.ownerId.toLowerCase();
    }
    const ownerEmail = space.ownerEmail?.trim().toLowerCase();
    return !!ownerEmail && member.email.trim().toLowerCase() === ownerEmail;
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (this.dirTimer) clearTimeout(this.dirTimer);
  }
}
