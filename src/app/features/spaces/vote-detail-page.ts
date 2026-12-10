import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { Dish, Vote, VoteResult } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { AvatarComponent } from '../../shared/avatar.component';
import { SelectComponent, SelectOption } from '../../shared/select.component';
import { SpaceContext } from '../space-context.service';

type SaveStatus = 'idle' | 'saving' | 'saved' | 'invalid' | 'error';

@Component({
  selector: 'app-vote-detail-page',
  imports: [RouterLink, AvatarComponent, SelectComponent],
  templateUrl: './vote-detail-page.html',
  styleUrl: './vote-detail-page.scss',
})
export class VoteDetailPage implements OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  readonly auth = inject(AuthService);
  readonly ctx = inject(SpaceContext);

  readonly vote = signal<Vote | null>(null);
  readonly dishes = signal<Dish[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');

  /** 多选：勾选后自动保存 */
  readonly selectedIds = signal<string[]>([]);
  readonly recipeByDish = signal<Record<string, string>>({});
  readonly note = signal('');
  readonly saveStatus = signal<SaveStatus>('idle');
  readonly saveError = signal('');

  private readonly voteId = this.route.snapshot.paramMap.get('voteId') ?? '';
  readonly currentUserId = this.auth.user()?.id ?? '';
  private hydrating = false;
  private lastSavedSignature = '';
  private saveSeq = 0;
  private saveTimer?: ReturnType<typeof setTimeout>;

  readonly myResults = computed<VoteResult[]>(() =>
    this.vote()?.results.filter((result) => result.userId === this.currentUserId) ?? [],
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

  /** 结束时间已过或已关闭；链接仍可打开查看，只是不能再改 */
  readonly closed = computed(() => {
    const vote = this.vote();
    if (!vote) return false;
    if (vote.status !== 'OPEN') return true;
    return !!vote.deadline && new Date(vote.deadline).getTime() <= Date.now();
  });

  /** 每人强制只能选择 topN + 1 道 */
  readonly requiredCount = computed(() => (this.vote()?.topN ?? 1) + 1);
  readonly candidateEnough = computed(() => this.candidates().length >= this.requiredCount());

  readonly canParticipate = computed(() => {
    const vote = this.vote();
    if (!vote) return false;
    if (!vote.memberIds?.length) return true;
    return vote.memberIds.includes(this.currentUserId);
  });

  readonly canModify = computed(
    () => this.canParticipate() && !this.closed() && this.candidateEnough(),
  );

  readonly hint = computed(() => {
    const vote = this.vote();
    if (!vote) return '';
    if (this.closed()) return '投票已结束，链接仍可查看结果，但不能再修改选择。';
    if (!this.canParticipate()) return '你不是本次投票的参与成员，无法参与投票，只能查看结果。';
    if (!this.candidateEnough()) {
      return `候选菜只有 ${this.candidates().length} 道，无法选择 ${this.requiredCount()} 道，请联系发起人调整投票。`;
    }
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
        this.hydrate(vote);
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

  private hydrate(vote: Vote): void {
    this.hydrating = true;
    const mine = vote.results.filter((result) => result.userId === this.currentUserId);
    const ids = [...new Set(mine.map((result) => result.dishId))];
    const recipes: Record<string, string> = {};
    mine.forEach((result) => {
      if (result.recipeId) recipes[result.dishId] = result.recipeId;
    });
    const note = mine[0]?.note ?? '';
    this.selectedIds.set(ids);
    this.recipeByDish.set(recipes);
    this.note.set(note);
    this.lastSavedSignature = this.signature(ids, recipes, note);
    this.saveStatus.set(mine.length ? 'saved' : 'idle');
    this.hydrating = false;
  }

  recipeOptions(dishId: string): SelectOption[] {
    return (
      this.candidates()
        .find((candidate) => candidate.id === dishId)
        ?.recipes.map((recipe) => ({ value: recipe.id, label: recipe.title })) ?? []
    );
  }

  dishLabel(dishId: string): string {
    return this.candidates().find((candidate) => candidate.id === dishId)?.name ?? '已删除的菜品';
  }

  isSelected(dishId: string): boolean {
    return this.selectedIds().includes(dishId);
  }

  toggleDish(dishId: string, checked: boolean): void {
    if (checked && this.selectedIds().length >= this.requiredCount() && !this.isSelected(dishId)) {
      this.toast.error(`只能选择 ${this.requiredCount()} 道菜，请先取消一道再选`);
      return;
    }
    const next = checked
      ? [...new Set([...this.selectedIds(), dishId])]
      : this.selectedIds().filter((id) => id !== dishId);
    this.selectedIds.set(next);
    if (!checked) {
      this.recipeByDish.update((map) => {
        const copy = { ...map };
        delete copy[dishId];
        return copy;
      });
    }
    this.scheduleAutoSave();
  }

  setRecipe(dishId: string, recipeId: string): void {
    this.recipeByDish.update((map) => ({ ...map, [dishId]: recipeId }));
    this.scheduleAutoSave();
  }

  onNote(value: string): void {
    this.note.set(value);
    this.scheduleAutoSave();
  }

  /** 随机选择「入选菜数」数量的菜品，并立即自动保存 */
  randomSelect(): void {
    const vote = this.vote();
    if (!vote || !this.canModify()) return;
    const count = this.requiredCount();
    const pool = [...this.candidates()];
    const picked: string[] = [];
    while (picked.length < count && pool.length) {
      const index = Math.floor(Math.random() * pool.length);
      picked.push(pool.splice(index, 1)[0].id);
    }
    this.selectedIds.set(picked);
    this.recipeByDish.set({});
    this.autoSave(true);
  }

  private scheduleAutoSave(): void {
    if (this.hydrating) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.autoSave(false), 250);
  }

  private autoSave(force: boolean): void {
    const vote = this.vote();
    if (!vote || this.hydrating) return;
    if (!this.canModify()) {
      this.saveStatus.set('error');
      this.saveError.set(this.hint() || '当前不能修改选择');
      return;
    }

    const ids = this.selectedIds();
    const recipes = this.recipeByDish();
    const note = this.note();
    // 强制只能选择 topN + 1 道，否则不保存并提示失败
    if (ids.length !== this.requiredCount()) {
      const message = `保存失败：只能选择 ${this.requiredCount()} 道菜（当前 ${ids.length} 道）`;
      this.saveStatus.set('invalid');
      this.saveError.set(message);
      this.toast.error(message);
      return;
    }

    const sig = this.signature(ids, recipes, note);
    if (!force && sig === this.lastSavedSignature) {
      this.saveStatus.set('saved');
      return;
    }

    const seq = ++this.saveSeq;
    this.saveStatus.set('saving');
    this.saveError.set('');
    this.api
      .submitVoteResult(vote.id, {
        choices: ids.map((dishId) => ({ dishId, recipeId: recipes[dishId] || undefined })),
        source: 'SELECT',
        note: note.trim(),
      })
      .subscribe({
        next: (updated) => {
          if (seq !== this.saveSeq) return;
          this.vote.set(updated);
          this.lastSavedSignature = sig;
          this.saveStatus.set('saved');
          this.toast.success('选择已自动保存');
        },
        error: (err) => {
          if (seq !== this.saveSeq) return;
          const message = apiError(err);
          this.saveStatus.set('error');
          this.saveError.set(message);
          this.toast.error(message);
        },
      });
  }

  private signature(ids: string[], recipes: Record<string, string>, note: string): string {
    return JSON.stringify({
      ids: [...ids].sort(),
      recipes: Object.entries(recipes).filter(([, v]) => !!v).sort(),
      note: note.trim(),
    });
  }

  formatDateTime(value: string): string {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  sourceLabel(result: VoteResult): string {
    return result.source === 'WHEEL' ? '转盘' : '选菜';
  }

  ngOnDestroy(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
  }
}
