import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { Dish, Vote, VoteResult, VoteSource } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { AvatarComponent } from '../../shared/avatar.component';
import { SelectComponent, SelectOption } from '../../shared/select.component';
import { SpaceContext } from '../space-context.service';

@Component({
  selector: 'app-vote-detail-page',
  imports: [RouterLink, AvatarComponent, SelectComponent],
  templateUrl: './vote-detail-page.html',
  styleUrl: './vote-detail-page.scss',
})
export class VoteDetailPage {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  readonly auth = inject(AuthService);
  readonly ctx = inject(SpaceContext);

  readonly vote = signal<Vote | null>(null);
  readonly dishes = signal<Dish[]>([]);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly selected = signal('');
  readonly recipeId = signal('');
  readonly note = signal('');

  private readonly voteId = this.route.snapshot.paramMap.get('voteId') ?? '';
  readonly currentUserId = this.auth.user()?.id ?? '';

  readonly myChoice = computed<VoteResult | null>(
    () => this.vote()?.results.find((result) => result.userId === this.currentUserId) ?? null,
  );

  readonly candidates = computed(() => {
    const vote = this.vote();
    if (!vote) return [];
    return vote.dishIds.map((id) => {
      const dish = this.dishes().find((item) => item.id === id);
      return {
        id,
        name: dish?.name ?? '已删除的菜品',
        recipes: (dish?.recipeIds ?? []).map((recipeId, index) => ({
          id: recipeId,
          title: dish?.recipeTitles?.[index] ?? '菜谱',
        })),
      };
    });
  });

  readonly availableRecipes = computed(
    () => this.candidates().find((item) => item.id === this.selected())?.recipes ?? [],
  );

  readonly recipeOptions = computed<SelectOption[]>(() =>
    this.availableRecipes().map((recipe) => ({ value: recipe.id, label: recipe.title })),
  );

  /** 结束时间已过或已关闭 */
  readonly closed = computed(() => {
    const vote = this.vote();
    if (!vote) return false;
    if (vote.status !== 'OPEN') return true;
    return !!vote.deadline && new Date(vote.deadline).getTime() <= Date.now();
  });

  /** 只有参与名单内的空间成员才能投票 */
  readonly canParticipate = computed(() => {
    const vote = this.vote();
    if (!vote || this.closed()) return false;
    if (!vote.memberIds?.length) return true;
    return vote.memberIds.includes(this.currentUserId);
  });

  readonly participantHint = computed(() => {
    const vote = this.vote();
    if (!vote) return '';
    if (this.closed()) return '本次投票已结束，结果仅供参考。';
    if (!this.canParticipate()) return '你不是本次投票的参与成员，无法参与投票，只能查看结果。';
    return '';
  });

  readonly winners = computed(() => {
    const vote = this.vote();
    if (!vote) return [];
    return vote.winners.map((id) => ({
      id,
      name: this.dishes().find((dish) => dish.id === id)?.name ?? '已删除的菜品',
    }));
  });

  readonly groupedResults = computed(() => {
    const vote = this.vote();
    if (!vote) return [];
    const groups = new Map<string, VoteResult[]>();
    for (const result of vote.results) {
      groups.set(result.dishId, [...(groups.get(result.dishId) ?? []), result]);
    }
    return [...groups.entries()]
      .map(([dishId, results]) => ({
        dishId,
        name: results[0]?.dishName ?? '未知菜品',
        results,
      }))
      .sort((a, b) => b.results.length - a.results.length);
  });

  constructor() {
    this.load();
  }

  load(): void {
    if (!this.voteId) {
      this.error.set('投票不存在');
      this.loading.set(false);
      return;
    }
    this.api.getVote(this.voteId).subscribe({
      next: (vote) => {
        this.vote.set(vote);
        const mine = vote.results.find((result) => result.userId === this.currentUserId);
        if (mine) {
          this.selected.set(mine.dishId);
          this.recipeId.set(mine.recipeId ?? '');
          this.note.set(mine.note ?? '');
        }
        this.loading.set(false);
      },
      error: (err) => {
        this.error.set(apiError(err));
        this.loading.set(false);
      },
    });
    this.api.listDishes(this.ctx.spaceId(), { page: 1, pageSize: 200 }).subscribe({
      next: (res) => this.dishes.set(res.items),
      error: () => {},
    });
  }

  choose(dishId: string): void {
    this.selected.set(dishId);
    this.recipeId.set('');
  }

  submit(source: VoteSource): void {
    const vote = this.vote();
    if (!vote || this.busy()) return;
    if (!this.canParticipate()) {
      this.toast.error(this.participantHint() || '无法参与本次投票');
      return;
    }
    let dishId = this.selected();
    if (source === 'WHEEL') {
      dishId = vote.dishIds[Math.floor(Math.random() * vote.dishIds.length)] ?? '';
      this.selected.set(dishId);
      this.recipeId.set('');
    }
    if (!dishId) {
      this.toast.error('请先选择一道菜');
      return;
    }
    this.busy.set(true);
    this.api
      .submitVoteResult(vote.id, {
        dishId,
        source,
        recipeId: this.recipeId() || undefined,
        note: this.note().trim(),
      })
      .subscribe({
        next: (updated) => {
          this.busy.set(false);
          this.vote.set(updated);
          this.toast.success('投票已提交，发起人会收到通知');
        },
        error: (err) => {
          this.busy.set(false);
          this.toast.error(apiError(err));
        },
      });
  }

  formatDateTime(value: string): string {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  sourceLabel(source: VoteSource): string {
    return source === 'WHEEL' ? '转盘' : '选菜';
  }
}
