import { Component, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { Space } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { AvatarComponent } from '../../shared/avatar.component';
import { TopbarComponent } from '../../shared/topbar.component';

import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';

@Component({
  selector: 'app-trash-page',
  imports: [TopbarComponent, AvatarComponent, RouterLink, InfiniteScrollDirective],
  templateUrl: './trash-page.html',
  styleUrl: './trash-page.scss',
})
export class TrashPage implements OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);

  readonly spaces = signal<Space[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly hasMore = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly keyword = signal('');
  private searchTimer?: ReturnType<typeof setTimeout>;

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
    this.api.listTrash({ page: this.page(), pageSize: 12, search: this.keyword().trim() }).subscribe({
      next: (res) => {
        this.spaces.set(reset ? res.items : [...this.spaces(), ...res.items]);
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

  /** 只有创建人或系统管理员可以恢复；共享成员只读 */
  canRestore(space: Space): boolean {
    return space.myRole === 'OWNER' || !!space.isAdminView;
  }

  restore(space: Space): void {
    if (!this.canRestore(space)) {
      this.toast.error('只有空间创建人或系统管理员可以恢复');
      return;
    }
    this.api.restoreSpace(space.id).subscribe({
      next: () => {
        this.toast.success(`已恢复空间「${space.name}」`);
        this.spaces.update((items) => items.filter((s) => s.id !== space.id));
        this.total.update((t) => Math.max(0, t - 1));
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }
}
