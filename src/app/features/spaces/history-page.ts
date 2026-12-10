import { Component, computed, inject, signal } from '@angular/core';
import { apiError, ApiService } from '../../core/api.service';
import { HistoryEntry } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { SpaceContext } from '../space-context.service';

@Component({
  selector: 'app-history-page',
  imports: [],
  templateUrl: './history-page.html',
  styleUrl: './history-page.scss',
})
export class HistoryPage {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  readonly ctx = inject(SpaceContext);

  readonly entries = signal<HistoryEntry[]>([]);
  readonly filter = signal<'ALL' | 'VOTE' | 'WHEEL'>('ALL');
  readonly loading = signal(true);

  readonly grouped = computed(() => {
    const map = new Map<string, HistoryEntry[]>();
    for (const entry of this.entries()) {
      if (this.filter() !== 'ALL' && entry.source !== this.filter()) continue;
      map.set(entry.date, [...(map.get(entry.date) ?? []), entry]);
    }
    return [...map.entries()];
  });

  constructor() {
    this.api.listHistory(this.ctx.spaceId()).subscribe({
      next: (entries) => {
        this.entries.set(entries);
        this.loading.set(false);
      },
      error: (err) => {
        this.toast.error(apiError(err));
        this.loading.set(false);
      },
    });
  }

  count(source: 'VOTE' | 'WHEEL'): number {
    return this.entries().filter((entry) => entry.source === source).length;
  }
}
