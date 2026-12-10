import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { HistoryEntry } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { SpaceContext } from '../space-context.service';

import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';

@Component({
  selector: 'app-history-page',
  imports: [RouterLink, InfiniteScrollDirective],
  templateUrl: './history-page.html',
  styleUrl: './history-page.scss',
})
export class HistoryPage implements OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  readonly ctx = inject(SpaceContext);

  readonly entries = signal<HistoryEntry[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly hasMore = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly filter = signal<'ALL' | 'VOTE' | 'WHEEL'>('ALL');
  readonly keyword = signal('');
  private searchTimer?: ReturnType<typeof setTimeout>;

  readonly grouped = computed(() => {
    const map = new Map<string, HistoryEntry[]>();
    for (const entry of this.entries()) {
      map.set(entry.date, [...(map.get(entry.date) ?? []), entry]);
    }
    return [...map.entries()];
  });

  constructor() {
    this.load(true);
  }

  load(reset = true): void {
    if (reset) {
      this.page.set(1);
      this.loading.set(true);
    } else {
      this.loadingMore.set(true);
    }
    const source: 'VOTE' | 'WHEEL' | undefined =
      this.filter() === 'ALL' ? undefined : (this.filter() as 'VOTE' | 'WHEEL');
    this.api
      .listHistory(this.ctx.spaceId(), {
        page: this.page(),
        pageSize: 30,
        search: this.keyword().trim(),
        source,
      })
      .subscribe({
        next: (res) => {
          this.entries.set(reset ? res.items : [...this.entries(), ...res.items]);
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

  setFilter(value: 'ALL' | 'VOTE' | 'WHEEL'): void {
    this.filter.set(value);
    this.load(true);
  }

  onSearch(value: string): void {
    this.keyword.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(true), 300);
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }
}
