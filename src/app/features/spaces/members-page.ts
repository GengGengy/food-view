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
import { SpaceMember, UserDirectoryItem } from '../../core/models';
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
  readonly ctx = inject(SpaceContext);

  readonly members = signal<SpaceMember[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly hasMore = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly keyword = signal('');

  // 添加成员（多选下拉）
  readonly showAdd = signal(false);
  readonly directory = signal<UserDirectoryItem[]>([]);
  readonly dirPage = signal(1);
  readonly dirHasMore = signal(false);
  readonly dirLoading = signal(false);
  readonly dirKeyword = signal('');
  readonly dirOpen = signal(false);
  readonly pickedUsers = signal<UserDirectoryItem[]>([]);
  readonly busy = signal(false);
  readonly fieldErrors = signal<FieldErrors>({});
  private readonly combo = viewChild<ElementRef<HTMLElement>>('combo');

  // 编辑成员
  readonly editing = signal<SpaceMember | null>(null);
  readonly editNote = signal('');
  readonly editCanManage = signal(false);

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
      this.page.set(1);
      this.loading.set(true);
    } else {
      this.loadingMore.set(true);
    }
    this.api.listMembers(this.ctx.spaceId(), { page: this.page(), pageSize: 10, search: this.keyword().trim() }).subscribe({
      next: (res) => {
        this.members.set(reset ? res.items : [...this.members(), ...res.items]);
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

  // ---------- 添加成员 ----------
  openAdd(): void {
    this.fieldErrors.set({});
    this.pickedUsers.set([]);
    this.dirKeyword.set('');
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
      this.dirPage.set(1);
      this.dirLoading.set(true);
    }
    this.api.listDirectory({ page: this.dirPage(), pageSize: 10, search: keyword }).subscribe({
      next: (res) => {
        const taken = new Set(this.members().map((m) => m.userId));
        const picked = new Set(this.pickedIds());
        const items = res.items.filter((u) => !taken.has(u.id) && !picked.has(u.id));
        this.directory.set(reset ? items : [...this.directory(), ...items]);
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
    this.dirPage.update((p) => p + 1);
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
    } else {
      this.pickedUsers.update((list) => [...list, user]);
    }
  }

  removePicked(id: string): void {
    this.pickedUsers.update((list) => list.filter((u) => u.id !== id));
  }

  confirmAdd(): void {
    const errors = validate({
      userIds: this.pickedUsers().length ? null : '请选择要添加的用户',
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) return;
    this.busy.set(true);
    const ids = this.pickedIds();
    let pending = ids.length;
    let failed = 0;
    ids.forEach((id) => {
      this.api.addMember(this.ctx.spaceId(), id).subscribe({
        next: () => {
          pending -= 1;
          if (pending === 0) this.finishAdd(failed);
        },
        error: (err) => {
          failed += 1;
          pending -= 1;
          this.toast.error(apiError(err));
          if (pending === 0) this.finishAdd(failed);
        },
      });
    });
  }

  private finishAdd(failed: number): void {
    this.busy.set(false);
    if (failed) {
      this.load(true);
      return;
    }
    this.showAdd.set(false);
    this.pickedUsers.set([]);
    this.toast.success('成员已添加');
    this.load(true);
  }

  // ---------- 编辑成员 ----------
  openEdit(member: SpaceMember): void {
    this.editing.set(member);
    this.editNote.set(member.note ?? '');
    this.editCanManage.set(member.canManage);
  }

  saveEdit(): void {
    const member = this.editing();
    if (!member) return;
    const noteError = vOptional(this.editNote(), '备注', 100);
    if (noteError) {
      this.toast.error(noteError);
      return;
    }
    this.busy.set(true);
    this.api.updateMember(this.ctx.spaceId(), member.id, this.editCanManage(), this.editNote().trim()).subscribe({
      next: () => {
        this.busy.set(false);
        this.editing.set(null);
        this.toast.success('成员已更新');
        this.load(true);
      },
      error: (err) => {
        this.busy.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  remove(member: SpaceMember): void {
    if (!window.confirm(`确定将 ${member.displayName || member.email} 移出空间吗？`)) return;
    this.api.removeMember(this.ctx.spaceId(), member.id).subscribe({
      next: () => {
        this.toast.success('成员已移除');
        this.members.update((items) => items.filter((m) => m.id !== member.id));
        this.total.update((t) => Math.max(0, t - 1));
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  canManageMembers(): boolean {
    return this.ctx.isOwner() || !!this.ctx.space()?.isAdminView;
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (this.dirTimer) clearTimeout(this.dirTimer);
  }
}
