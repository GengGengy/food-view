import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { Category, Dish, Vote } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';
import { SelectComponent, SelectOption } from '../../shared/select.component';
import { SpaceContext } from '../space-context.service';

const COLORS = ['#f6c177', '#eb8a7b', '#93c5a3', '#8fb8de', '#c4a7d8', '#e6b3c8', '#a8c9c9', '#d8c48a'];
const MAX_DISHES = 200;
const COLLAPSE_COUNT = 18;
const SPIN_MS = 3400;

interface WheelItemView {
  id: string;
  name: string;
}

interface WheelSegment {
  id: string;
  name: string;
  path: string;
  color: string;
  textX: number;
  textY: number;
  textRotate: number;
  fontSize: number;
}

interface WheelLeader {
  id: string;
  name: string;
  points: string;
  labelX: number;
  labelY: number;
}

interface WheelModel {
  viewBox: string;
  segments: WheelSegment[];
  leaders: WheelLeader[];
  showInsideLabels: boolean;
}

function polar(angleDeg: number, radius: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: Math.cos(rad) * radius, y: Math.sin(rad) * radius };
}

/** 构建 SVG 转盘：菜名放得进扇区就放里面，放不下则用引线拉到外圈 */
function buildWheel(items: WheelItemView[]): WheelModel {
  const radius = 190;
  const n = items.length;
  // 留出外圈标签空间
  const viewBox = '-280 -280 560 560';
  if (!n) return { viewBox, segments: [], leaders: [], showInsideLabels: true };

  const step = 360 / n;
  const showInsideLabels = step >= 13;

  const segments: WheelSegment[] = items.map((item, i) => {
    const start = -90 + i * step;
    const end = start + step;
    const p0 = polar(start, radius);
    const p1 = polar(end, radius);
    const largeArc = step > 180 ? 1 : 0;
    const mid = start + step / 2;
    const fontSize = Math.min(13, Math.max(8, step * 0.5));
    const textPos = polar(mid, radius * 0.6);
    let textRotate = mid + 90;
    if (textRotate > 90 && textRotate < 270) textRotate += 180;
    return {
      id: item.id,
      name: item.name,
      path: `M 0 0 L ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} Z`,
      color: COLORS[i % COLORS.length],
      textX: textPos.x,
      textY: textPos.y,
      textRotate,
      fontSize,
    };
  });

  const leaders: WheelLeader[] = showInsideLabels
    ? []
    : items.map((item, i) => {
        const mid = -90 + i * step + step / 2;
        const inner = polar(mid, radius * 0.96);
        const outer = polar(mid, radius + 16);
        const label = polar(mid, radius + 44);
        return {
          id: item.id,
          name: item.name,
          points: `${inner.x.toFixed(2)},${inner.y.toFixed(2)} ${outer.x.toFixed(2)},${outer.y.toFixed(2)} ${label.x.toFixed(2)},${label.y.toFixed(2)}`,
          labelX: polar(mid, radius + 58).x,
          labelY: polar(mid, radius + 58).y,
        };
      });

  return { viewBox, segments, leaders, showInsideLabels };
}

@Component({
  selector: 'app-wheel-page',
  imports: [RouterLink, InfiniteScrollDirective, SelectComponent],
  templateUrl: './wheel-page.html',
  styleUrl: './wheel-page.scss',
})
export class WheelPage implements OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  readonly ctx = inject(SpaceContext);

  readonly dishes = signal<Dish[]>([]);
  readonly dishMap = signal<Map<string, Dish>>(new Map());
  readonly categories = signal<Category[]>([]);

  readonly categoryOptions = computed<SelectOption[]>(() => [
    { value: '', label: '全部分类' },
    ...this.categories().map((category) => ({ value: category.id, label: category.name })),
  ]);
  readonly configDishes = signal<WheelItemView[]>([]);
  readonly selectedIds = signal<string[]>([]);
  readonly activeVote = signal<Vote | null>(null);
  readonly metaLoading = signal(true);
  readonly categoryId = signal('');
  readonly keyword = signal('');
  readonly page = signal(1);
  readonly hasMore = signal(false);
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly expanded = signal(false);
  readonly expandedList = signal(false);
  readonly rotation = signal(0);
  readonly spinning = signal(false);
  readonly result = signal<WheelItemView | null>(null);
  readonly maxDishes = MAX_DISHES;

  /** 转盘配置保存状态：修改菜品后立即写库 */
  readonly configSaving = signal(false);
  readonly configSaved = signal(true);
  /** 转盘结果的落库状态：落点算完就请求后端保存 */
  readonly recordStatus = signal<'idle' | 'saving' | 'saved' | 'error'>('idle');
  readonly voteStatus = signal<'idle' | 'saving' | 'saved' | 'error'>('idle');

  private searchTimer?: ReturnType<typeof setTimeout>;
  private spinTimer?: ReturnType<typeof setTimeout>;
  private saveInFlight = false;
  private savePending = false;
  private metaPending = 3;
  private spinDone = false;
  private spinHadVote = false;

  /** 转盘实际使用：有进行中投票时用候选菜，否则用空间保存的选择 */
  readonly items = computed<WheelItemView[]>(() => {
    const vote = this.activeVote();
    const ids = vote ? vote.dishIds : this.selectedIds();
    const map = new Map(this.configDishes().map((d) => [d.id, d.name]));
    const dishes = this.dishMap();
    return ids.map((id) => ({ id, name: map.get(id) ?? dishes.get(id)?.name ?? '已删除菜品' }));
  });

  readonly wheelModel = computed(() => buildWheel(this.items()));

  readonly visibleSelection = computed(() => {
    const list = this.selectedIds();
    return this.expanded() ? list : list.slice(0, COLLAPSE_COUNT);
  });

  /** 可选菜品超过 18 道时折叠 */
  readonly visibleDishes = computed(() => {
    const list = this.dishes();
    return this.expandedList() ? list : list.slice(0, COLLAPSE_COUNT);
  });

  constructor() {
    this.loadMeta();
    this.loadDishes(true);
  }

  loadMeta(): void {
    const spaceId = this.ctx.spaceId();
    this.api.listCategories(spaceId, { page: 1, pageSize: 200 }).subscribe({
      next: (res) => { this.categories.set(res.items); this.markMetaDone(); },
      error: () => this.markMetaDone(),
    });
    this.api.getWheelConfig(spaceId).subscribe({
      next: (config) => {
        this.selectedIds.set(config.dishIds);
        this.configDishes.set(config.dishes);
        this.markMetaDone();
      },
      error: (err) => {
        this.markMetaDone();
        this.toast.error(apiError(err));
      },
    });
    this.api.activeVote(spaceId).subscribe({
      next: (vote) => { this.activeVote.set(vote); this.markMetaDone(); },
      error: () => this.markMetaDone(),
    });
  }

  private markMetaDone(): void {
    this.metaPending = Math.max(0, this.metaPending - 1);
    if (this.metaPending === 0) this.metaLoading.set(false);
  }

  loadDishes(reset = true): void {
    if (reset) {
      this.page.set(1);
      this.loading.set(true);
    } else {
      this.loadingMore.set(true);
    }
    this.api
      .listDishes(this.ctx.spaceId(), {
        page: this.page(),
        pageSize: 60,
        search: this.keyword().trim(),
        categoryId: this.categoryId() || undefined,
      })
      .subscribe({
        next: (res) => {
          this.dishes.set(reset ? res.items : [...this.dishes(), ...res.items]);
          this.mergeDishMap(res.items);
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
    this.loadDishes(false);
  }

  onCategory(value: string): void {
    this.categoryId.set(value);
    this.loadDishes(true);
  }

  onSearch(value: string): void {
    this.keyword.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.loadDishes(true), 300);
  }

  categoryName(id: string): string {
    return this.categories().find((c) => c.id === id)?.name ?? '';
  }

  segmentColor(index: number): string {
    return COLORS[index % COLORS.length];
  }

  dishName(id: string): string {
    return (
      this.configDishes().find((d) => d.id === id)?.name ??
      this.dishMap().get(id)?.name ??
      '已删除菜品'
    );
  }

  isSelected(id: string): boolean {
    return this.selectedIds().includes(id);
  }

  toggle(id: string, checked: boolean): void {
    if (checked && this.selectedIds().length >= MAX_DISHES) {
      this.toast.error(`转盘最多添加 ${MAX_DISHES} 道菜`);
      return;
    }
    const next = checked
      ? [...this.selectedIds(), id]
      : this.selectedIds().filter((item) => item !== id);
    this.selectedIds.set(next);
    this.saveConfig();
  }

  selectAll(): void {
    const room = MAX_DISHES - this.selectedIds().length;
    const add = this.dishes()
      .map((d) => d.id)
      .filter((id) => !this.selectedIds().includes(id))
      .slice(0, Math.max(0, room));
    if (!add.length) {
      this.toast.info(room <= 0 ? `已达上限 ${MAX_DISHES} 道` : '当前筛选下没有可添加的菜品');
      return;
    }
    this.selectedIds.set([...this.selectedIds(), ...add]);
    this.saveConfig();
  }

  clearAll(): void {
    this.selectedIds.set([]);
    this.saveConfig();
  }

  removeSelected(id: string): void {
    this.toggle(id, false);
  }

  /**
   * 每次勾选/移除/全选/清空后立即请求后端存库。
   * 若上一次请求还在途，则标记 pending，等它返回后再用最新选择补发一次，
   * 保证最终保存的一定是用户最后的状态，也不会被旧响应覆盖当前选择。
   */
  private saveConfig(): void {
    this.configSaved.set(false);
    if (this.saveInFlight) {
      this.savePending = true;
      return;
    }
    this.saveInFlight = true;
    this.configSaving.set(true);
    this.api.saveWheelConfig(this.ctx.spaceId(), this.selectedIds()).subscribe({
      next: (config) => {
        this.saveInFlight = false;
        this.configSaving.set(false);
        // 只同步菜名快照，不用服务端结果覆盖用户当前选择，避免并发时回退
        this.configDishes.set(config.dishes);
        if (this.savePending) {
          this.savePending = false;
          this.saveConfig();
        } else {
          this.configSaved.set(true);
        }
      },
      error: (err) => {
        this.saveInFlight = false;
        this.savePending = false;
        this.configSaving.set(false);
        this.configSaved.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  private mergeDishMap(items: Dish[]): void {
    this.dishMap.update((map) => {
      const next = new Map(map);
      items.forEach((dish) => next.set(dish.id, dish));
      return next;
    });
  }

  /**
   * 点击转盘：先在前端算好落点（目标扇区和最终角度），立即请求后端保存本次记录，
   * 动画只负责把这个结果转到位。这样即使中途关闭页面，记录也不会丢。
   */
  spin(): void {
    if (this.spinning()) return;
    const items = this.items();
    if (items.length < 2) {
      this.toast.error('至少需要两道菜才能转盘');
      return;
    }
    this.result.set(null);
    this.spinning.set(true);
    this.spinDone = false;
    this.spinHadVote = !!this.activeVote();
    this.recordStatus.set('idle');
    this.voteStatus.set('idle');

    // 1) 前端计算落点
    const index = Math.floor(Math.random() * items.length);
    const item = items[index];
    const step = 360 / items.length;
    const targetMod = ((-(index * step + step / 2)) % 360 + 360) % 360;
    const currentMod = ((this.rotation() % 360) + 360) % 360;
    const delta = (targetMod - currentMod + 360) % 360;
    this.rotation.set(this.rotation() + 360 * 6 + delta);

    // 2) 计算完成即请求后端保存记录（同时写历史；有投票则提交投票结果）
    const vote = this.activeVote();
    this.persistSpinResult(item, vote);

    // 3) 动画结束展示结果
    this.spinTimer = setTimeout(() => this.finish(item), SPIN_MS + 60);
  }

  private persistSpinResult(item: WheelItemView, vote: Vote | null): void {
    const spaceId = this.ctx.spaceId();
    this.recordStatus.set('saving');
    this.api.recordWheelPick(spaceId, item.id).subscribe({
      next: () => {
        this.recordStatus.set('saved');
        if (!vote) {
          this.notifySpin(item, false);
          return;
        }
        this.voteStatus.set('saving');
        this.api.submitVoteResult(vote.id, { dishId: item.id, source: 'WHEEL', note: '转盘结果' }).subscribe({
          next: () => {
            this.voteStatus.set('saved');
            this.api.activeVote(spaceId).subscribe((latest) => this.activeVote.set(latest));
            this.notifySpin(item, true);
          },
          error: (err) => {
            this.voteStatus.set('error');
            this.toast.error(apiError(err));
          },
        });
      },
      error: (err) => {
        this.recordStatus.set('error');
        this.toast.error(apiError(err));
      },
    });
  }

  private finish(item: WheelItemView): void {
    this.spinning.set(false);
    this.result.set(item);
    this.spinDone = true;
    this.notifySpin(item, this.spinHadVote);
  }

  /** 等动画结束再提示，避免提前剧透结果 */
  private notifySpin(item: WheelItemView, hasVote: boolean): void {
    if (!this.spinDone || this.recordStatus() !== 'saved') return;
    if (hasVote && this.voteStatus() === 'saving') return;
    if (hasVote && this.voteStatus() === 'saved') {
      this.toast.success(`「${item.name}」已提交投票并保存记录，发起人会收到通知`);
      return;
    }
    if (hasVote && this.voteStatus() === 'error') {
      this.toast.info(`「${item.name}」已保存记录，但投票结果提交失败`);
      return;
    }
    this.toast.success(`今天就吃：${item.name}（记录已保存）`);
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (this.spinTimer) clearTimeout(this.spinTimer);
  }
}
