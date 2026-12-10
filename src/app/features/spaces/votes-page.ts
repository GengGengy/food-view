import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { environment } from '../../../environments/environment';
import { apiError, ApiService } from '../../core/api.service';
import { Category, Dish, Recipe, SpaceMember, Vote, VoteResult } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vInt, vNonEmpty, vOptional, vRequired } from '../../core/validation';
import { SpaceContext } from '../space-context.service';

@Component({
  selector: 'app-votes-page',
  imports: [],
  templateUrl: './votes-page.html',
  styleUrl: './votes-page.scss',
})
export class VotesPage {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  readonly ctx = inject(SpaceContext);

  readonly votes = signal<Vote[]>([]);
  readonly dishes = signal<Dish[]>([]);
  readonly categories = signal<Category[]>([]);
  readonly recipes = signal<Recipe[]>([]);
  readonly members = signal<SpaceMember[]>([]);
  readonly loading = signal(true);
  readonly showCreate = signal(false);
  readonly title = signal('今天吃什么？');
  readonly note = signal('');
  readonly voteDate = signal(this.today());
  readonly deadline = signal('');
  readonly selectedIds = signal<string[]>([]);
  readonly scopeCategoryIds = signal<string[]>([]);
  readonly memberIds = signal<string[]>([]);
  readonly topN = signal(1);
  readonly fieldErrors = signal<FieldErrors>({});
  readonly highlight = this.route.snapshot.queryParamMap.get('highlight');

  readonly activeVote = computed(() => this.votes().find((vote) => vote.status === 'OPEN') ?? null);

  readonly candidateDishes = computed(() => {
    const scope = this.scopeCategoryIds();
    return scope.length ? this.dishes().filter((dish) => scope.includes(dish.categoryId)) : this.dishes();
  });

  constructor() {
    this.load();
  }

  load(): void {
    const id = this.ctx.spaceId();
    this.api.listCategories(id).subscribe({
      next: (categories) => this.categories.set(categories),
      error: (err) => this.toast.error(apiError(err)),
    });
    this.api.listRecipes(id).subscribe({
      next: (recipes) => this.recipes.set(recipes),
      error: (err) => this.toast.error(apiError(err)),
    });
    this.api.listDishes(id).subscribe({
      next: (dishes) => this.dishes.set(dishes),
      error: (err) => this.toast.error(apiError(err)),
    });
    this.api.listMembers(id).subscribe({
      next: (members) => this.members.set(members),
      error: (err) => this.toast.error(apiError(err)),
    });
    this.api.listVotes(id).subscribe({
      next: (votes) => {
        this.votes.set(votes);
        this.loading.set(false);
      },
      error: (err) => {
        this.toast.error(apiError(err));
        this.loading.set(false);
      },
    });
  }

  toggleDish(id: string, checked: boolean): void {
    this.selectedIds.update((ids) => (checked ? [...ids, id] : ids.filter((item) => item !== id)));
  }

  toggleCategory(id: string, checked: boolean): void {
    this.scopeCategoryIds.update((ids) => (checked ? [...ids, id] : ids.filter((item) => item !== id)));
    // 范围变化后清掉不在范围内的候选菜
    const allowed = this.dishes().filter((dish) => !this.scopeCategoryIds().length || this.scopeCategoryIds().includes(dish.categoryId));
    this.selectedIds.update((ids) => ids.filter((id) => allowed.some((dish) => dish.id === id)));
  }

  toggleMember(id: string, checked: boolean): void {
    this.memberIds.update((ids) => (checked ? [...ids, id] : ids.filter((item) => item !== id)));
  }

  selectAllMembers(): void {
    this.memberIds.set(this.members().filter((m) => m.canView).map((m) => m.userId));
  }

  categoryName(id: string): string {
    return this.categories().find((category) => category.id === id)?.name ?? '未分类';
  }

  recipeName(id?: string): string {
    return id ? this.recipes().find((recipe) => recipe.id === id)?.title ?? '菜谱已删除' : '未选菜谱';
  }

  /** ISO UTC 时间转为本地可读时间，避免直接 slice 显示成 UTC */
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
      .map((id) => this.members().find((m) => m.userId === id)?.displayName || this.members().find((m) => m.userId === id)?.email || '已移除成员')
      .join('、');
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
    const topNError = vInt(this.topN(), '入选菜数', 1, Math.max(1, selected.length), true);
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
      dishIds: vNonEmpty(selected, '候选菜'),
      topN: topNError ?? (selected.length > 0 && this.topN() > selected.length ? `入选菜数不能超过候选菜数量（${selected.length}）` : null),
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) return;
    this.api
      .createVote(this.ctx.spaceId(), {
        title: this.title().trim(),
        note: this.note().trim(),
        voteDate: this.voteDate(),
        deadline: new Date(deadlineValue).toISOString(),
        categoryIds: this.scopeCategoryIds(),
        dishIds: this.selectedIds(),
        topN: this.topN(),
        memberIds: this.memberIds(),
      })
      .subscribe({
        next: () => {
          this.toast.success('投票已发起，可复制邀请链接发给参与成员');
          this.showCreate.set(false);
          this.selectedIds.set([]);
          this.scopeCategoryIds.set([]);
          this.memberIds.set([]);
          this.note.set('');
          this.load();
        },
        error: (err) => this.toast.error(apiError(err)),
      });
  }

  close(vote: Vote): void {
    if (!window.confirm(`确定结束投票「${vote.title}」吗？`)) return;
    this.api.closeVote(vote.id).subscribe({
      next: () => {
        this.toast.success('投票已结束');
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  inviteLink(vote: Vote): string {
    return `${environment.frontendBaseUrl.replace(/\/$/, '')}/vote/${vote.id}?token=${vote.inviteToken}`;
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
    return new Date().toISOString().slice(0, 10);
  }
}
