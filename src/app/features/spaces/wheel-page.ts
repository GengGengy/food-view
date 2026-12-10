import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { Dish, Vote } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { SpaceContext } from '../space-context.service';

const COLORS = ['#f6c177', '#eb8a7b', '#93c5a3', '#8fb8de', '#c4a7d8', '#e6b3c8', '#a8c9c9', '#d8c48a'];
const MAX_DISHES = 99;

@Component({
  selector: 'app-wheel-page',
  imports: [RouterLink],
  templateUrl: './wheel-page.html',
  styleUrl: './wheel-page.scss',
})
export class WheelPage implements OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  readonly ctx = inject(SpaceContext);

  readonly dishes = signal<Dish[]>([]);
  readonly activeVote = signal<Vote | null>(null);
  readonly selectedIds = signal<string[]>(this.loadSelection());
  readonly keyword = signal('');
  readonly rotation = signal(0);
  readonly spinning = signal(false);
  readonly result = signal<Dish | null>(null);
  private timer?: ReturnType<typeof setTimeout>;

  readonly items = computed(() => {
    const vote = this.activeVote();
    if (vote) return this.dishes().filter((dish) => vote.dishIds.includes(dish.id));
    const ids = this.selectedIds();
    return this.dishes().filter((dish) => ids.includes(dish.id));
  });

  readonly visibleDishes = computed(() => {
    const kw = this.keyword().trim().toLowerCase();
    return kw ? this.dishes().filter((dish) => dish.name.toLowerCase().includes(kw)) : this.dishes();
  });

  readonly gradient = computed(() => {
    const items = this.items();
    if (!items.length) return '#eee';
    const step = 360 / items.length;
    const stops = items
      .map((_, i) => `${COLORS[i % COLORS.length]} ${i * step}deg ${(i + 1) * step}deg`)
      .join(', ');
    return `conic-gradient(from 0deg, ${stops})`;
  });

  constructor() {
    const id = this.ctx.spaceId();
    this.api.listDishes(id).subscribe({
      next: (dishes) => this.dishes.set(dishes),
      error: (err) => this.toast.error(apiError(err)),
    });
    this.api.activeVote(id).subscribe({
      next: (vote) => this.activeVote.set(vote),
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  color(index: number): string {
    return COLORS[index % COLORS.length];
  }

  toggle(id: string, checked: boolean): void {
    this.selectedIds.update((ids) => {
      if (!checked) return ids.filter((item) => item !== id);
      if (ids.includes(id)) return ids;
      if (ids.length >= MAX_DISHES) {
        this.toast.error(`转盘最多添加 ${MAX_DISHES} 道菜`);
        return ids;
      }
      return [...ids, id];
    });
    this.saveSelection();
  }

  selectAll(): void {
    const ids = this.dishes().slice(0, MAX_DISHES).map((dish) => dish.id);
    this.selectedIds.set(ids);
    this.saveSelection();
  }

  clearAll(): void {
    this.selectedIds.set([]);
    this.saveSelection();
  }

  spin(): void {
    if (this.spinning()) return;
    const items = this.items();
    if (items.length < 2) {
      this.toast.error('至少需要两道菜才能转盘');
      return;
    }
    this.result.set(null);
    this.spinning.set(true);
    const index = Math.floor(Math.random() * items.length);
    const step = 360 / items.length;
    const target = (360 - (index + 0.5) * step) % 360;
    const current = this.rotation() % 360;
    const delta = (target - current + 360) % 360;
    this.rotation.set(this.rotation() + 360 * 6 + delta);
    this.timer = setTimeout(() => this.finish(items[index]), 3450);
  }

  private finish(dish: Dish): void {
    this.spinning.set(false);
    this.result.set(dish);
    const vote = this.activeVote();
    const spaceId = this.ctx.spaceId();

    // 转盘结果始终进入历史记录
    this.api.recordWheelPick(spaceId, dish.id).subscribe({
      next: () => {
        if (vote) {
          this.api.submitVoteResult(vote.id, { dishId: dish.id, source: 'WHEEL', note: '转盘结果' }).subscribe({
            next: () => {
              this.toast.success(`「${dish.name}」已提交投票并记入历史，发起人会收到通知邮件`);
              this.api.activeVote(spaceId).subscribe((latest) => this.activeVote.set(latest));
            },
            error: (err) => this.toast.error(apiError(err)),
          });
        } else {
          this.toast.success(`今天就吃：${dish.name}（已记入历史）`);
        }
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  private storageKey(): string {
    return `fv_wheel_${this.ctx.spaceId()}`;
  }

  private loadSelection(): string[] {
    const raw = localStorage.getItem(`fv_wheel_${this.ctx.spaceId()}`);
    if (!raw) return [];
    try {
      return (JSON.parse(raw) as string[]).slice(0, MAX_DISHES);
    } catch {
      return [];
    }
  }

  private saveSelection(): void {
    localStorage.setItem(this.storageKey(), JSON.stringify(this.selectedIds()));
  }

  ngOnDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
  }
}
