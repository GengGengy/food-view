import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { environment } from '../../../environments/environment';
import { apiError, ApiService } from '../../core/api.service';
import { Category, Dish, SpaceMember, Vote, VoteResult } from '../../core/models';
import { ConfirmService } from '../../core/confirm.service';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vInt, vNonEmpty, vOptional, vRequired } from '../../core/validation';
import { AvatarComponent } from '../../shared/avatar.component';
import { SpaceContext } from '../space-context.service';

import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';

@Component({
  selector: 'app-votes-page',
  imports: [RouterLink, AvatarComponent, InfiniteScrollDirective],
  templateUrl: './votes-page.html',
  styleUrl: './votes-page.scss',
})
export class VotesPage implements OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private confirmDialog = inject(ConfirmService);
  private route = inject(ActivatedRoute);
  readonly ctx = inject(SpaceContext);

  readonly votes = signal<Vote[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly hasMore = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly keyword = signal('');
  readonly dishes = signal<Dish[]>([]);
  readonly categories = signal<Category[]>([]);
  readonly members = signal<SpaceMember[]>([]);
  readonly showCreate = signal(false);
  readonly title = signal('今天吃什么？');
  readonly note = signal('');
  readonly voteDate = signal(this.today());
  readonly deadline = signal(this.endOfToday());
  readonly selectedIds = signal<string[]>([]);
  readonly scopeCategoryIds = signal<string[]>([]);
  readonly memberIds = signal<string[]>([]);
  readonly topN = signal(1);
  readonly limit = 10;
  readonly expandedMembers = signal(false);
  readonly expandedCategories = signal(false);
  readonly expandedDishes = signal(false);
  readonly fieldErrors = signal<FieldErrors>({});
  readonly creating = signal(false);
  readonly closingId = signal('');
  readonly metaLoading = signal(true);
  readonly highlight = this.route.snapshot.queryParamMap.get('highlight');
  private metaPending = 3;
  private searchTimer?: ReturnType<typeof setTimeout>;

  readonly candidateDishes = computed(() => {
    const scope = this.scopeCategoryIds();
    return scope.length ? this.dishes().filter((dish) => scope.includes(dish.categoryId)) : this.dishes();
  });

  readonly visibleMembers = computed(() =>
    this.expandedMembers() ? this.members() : this.members().slice(0, this.limit),
  );
  readonly visibleCategories = computed(() =>
    this.expandedCategories() ? this.categories() : this.categories().slice(0, this.limit),
  );
  readonly visibleCandidateDishes = computed(() =>
    this.expandedDishes() ? this.candidateDishes() : this.candidateDishes().slice(0, this.limit),
  );

  /** 入选菜数最多为「候选菜数 - 1」，因为每人必须选 topN + 1 道 */
  readonly maxTopN = computed(() => Math.max(1, this.candidateDishes().length - 1));

  constructor() {
    this.load(true);
    this.loadMeta();
  }

  loadMeta(): void {
    const id = this.ctx.spaceId();
    this.api.listCategories(id, { page: 1, pageSize: 200 }).subscribe({
      next: (res) => { this.categories.set(res.items); this.markMetaDone(); },
      error: () => this.markMetaDone(),
    });
    this.api.listDishes(id, { page: 1, pageSize: 200 }).subscribe({
      next: (res) => { this.dishes.set(res.items); this.markMetaDone(); },
      error: () => this.markMetaDone(),
    });
    this.api.listMembers(id, { pageSize: 200 }).subscribe({
      next: (res) => { this.members.set(res.items); this.markMetaDone(); },
      error: () => this.markMetaDone(),
    });
  }

  private markMetaDone(): void {
    this.metaPending = Math.max(0, this.metaPending - 1);
    if (this.metaPending === 0) this.metaLoading.set(false);
  }

  load(reset = true): void {
    if (reset) {
      this.page.set(1);
      this.loading.set(true);
    } else {
      this.loadingMore.set(true);
    }
    this.api.listVotes(this.ctx.spaceId(), { page: this.page(), pageSize: 6, search: this.keyword().trim() }).subscribe({
      next: (res) => {
        this.votes.set(reset ? res.items : [...this.votes(), ...res.items]);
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

  toggleDish(id: string, checked: boolean): void {
    this.selectedIds.update((ids) => (checked ? [...ids, id] : ids.filter((item) => item !== id)));
  }

  toggleCategory(id: string, checked: boolean): void {
    this.scopeCategoryIds.update((ids) => (checked ? [...ids, id] : ids.filter((item) => item !== id)));
    const allowed = this.dishes().filter(
      (dish) => !this.scopeCategoryIds().length || this.scopeCategoryIds().includes(dish.categoryId),
    );
    this.selectedIds.update((ids) => ids.filter((id) => allowed.some((dish) => dish.id === id)));
  }

  toggleMember(id: string, checked: boolean): void {
    this.memberIds.update((ids) => (checked ? [...ids, id] : ids.filter((item) => item !== id)));
  }

  memberKey(member: SpaceMember): string {
    return member.userId ?? '';
  }

  selectAllMembers(): void {
    this.memberIds.set(this.members().map((m) => this.memberKey(m)).filter((id) => !!id));
  }

  categoryName(id: string): string {
    return this.categories().find((category) => category.id === id)?.name ?? '未分类';
  }

  clearError(field: string): void {
    this.fieldErrors.update((errors) => {
      if (!errors[field]) return errors;
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }

  create(): void {
    const selected = this.selectedIds();
    // 不勾选候选菜 = 全选当前范围（分类过滤后）的全部菜品
    const effectiveDishIds = selected.length ? selected : this.candidateDishes().map((dish) => dish.id);
    // 每人必须选 topN + 1 道，因此候选菜至少要 topN + 1 道
    const topNError = vInt(this.topN(), '入选菜数', 1, Math.max(1, effectiveDishIds.length - 1), true);
    const rangeError =
      effectiveDishIds.length && effectiveDishIds.length < this.topN() + 1
        ? `候选菜数量需至少 ${this.topN() + 1} 道（当前 ${effectiveDishIds.length} 道）`
        : null;
    const deadlineValue = this.deadline();
    let deadlineErr: string | null = vRequired(deadlineValue, '结束时间');
    if (!deadlineErr) {
      const time = new Date(deadlineValue).getTime();
      if (!Number.isFinite(time)) deadlineErr = '结束时间格式不正确';
      else if (time <= Date.now()) deadlineErr = '结束时间必须晚于当前时间';
    }
    const errors = validate({
      title: vRequired(this.title(), '投票标题', 60),
      note: vOptional(this.note(), '备注', 200),
      voteDate: vRequired(this.voteDate(), '投票日期'),
      deadline: deadlineErr,
      memberIds: vNonEmpty(this.memberIds(), '参与成员'),
      dishIds: effectiveDishIds.length ? null : '当前范围下没有可选的菜品',
      topN: rangeError ?? topNError,
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) return;
    if (this.creating()) return;
    this.creating.set(true);
    this.api
      .createVote(this.ctx.spaceId(), {
        title: this.title().trim(),
        note: this.note().trim(),
        voteDate: this.voteDate(),
        deadline: new Date(deadlineValue).toISOString(),
        categoryIds: this.scopeCategoryIds(),
        dishIds: effectiveDishIds,
        topN: this.topN(),
        memberIds: this.memberIds(),
      })
      .subscribe({
        next: () => {
          this.creating.set(false);
          this.toast.success('投票已发起，可复制邀请链接发给参与成员');
          this.showCreate.set(false);
          this.selectedIds.set([]);
          this.scopeCategoryIds.set([]);
          this.memberIds.set([]);
          this.note.set('');
          this.deadline.set(this.endOfToday());
          this.load(true);
        },
        error: (err) => {
          this.creating.set(false);
          this.toast.error(apiError(err));
        },
      });
  }

  async close(vote: Vote): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: '结束投票',
      message: `确定结束投票「${vote.title}」吗？`,
      confirmText: '结束投票',
      danger: true,
    });
    if (!ok) return;
    if (this.closingId()) return;
    this.closingId.set(vote.id);
    this.api.closeVote(vote.id).subscribe({
      next: () => {
        this.closingId.set('');
        this.toast.success('投票已结束');
        this.load(true);
      },
      error: (err) => {
        this.closingId.set('');
        this.toast.error(apiError(err));
      },
    });
  }

  /** 邀请链接与消息一致：/spaces/:spaceId/votes/:voteId，纯路径参数，无 token */
  inviteLink(vote: Vote): string {
    const base = environment.frontendBaseUrl.replace(/\/$/, '');
    return `${base}/spaces/${vote.spaceId}/votes/${vote.id}`;
  }

  copyLink(vote: Vote): void {
    const link = this.inviteLink(vote);
    const clipboard = navigator.clipboard;
    if (!clipboard) {
      this.toast.info(`请手动复制链接：${link}`);
      return;
    }
    void clipboard.writeText(link).then(
      () => this.toast.success('邀请链接已复制，发给成员即可参与'),
      () => this.toast.info(`请手动复制链接：${link}`),
    );
  }

  formatDateTime(value: string): string {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  memberNames(vote: Vote): string {
    if (!vote.memberIds?.length) return '全部成员';
    return vote.memberIds
      .map((id) => {
        const m = this.members().find((x) => x.userId === id);
        return m?.displayName || m?.email || '已移除成员';
      })
      .join('、');
  }

  groupedResults(vote: Vote): Array<{ dishId: string; name: string; results: VoteResult[] }> {
    const groups = new Map<string, VoteResult[]>();
    for (const result of vote.results) {
      groups.set(result.dishId, [...(groups.get(result.dishId) ?? []), result]);
    }
    return [...groups.entries()].map(([dishId, results]) => ({
      dishId,
      name: results[0]?.dishName ?? '未知菜品',
      results,
    }));
  }

  dishName(id: string): string {
    return this.dishes().find((dish) => dish.id === id)?.name ?? '已删除的菜品';
  }

  winnerNames(vote: Vote): string {
    return vote.winners.map((id) => this.dishName(id)).join('、') || '待投票产生';
  }

  private today(): string {
    const date = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  /** 结束时间默认「今天 24 点」= 次日 00:00（本地时区） */
  private endOfToday(): string {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T00:00`;
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }
}
