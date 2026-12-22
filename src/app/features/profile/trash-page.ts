import { Component, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { Space } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { AvatarComponent } from '../../shared/avatar.component';
import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';
import { TopbarComponent } from '../../shared/topbar.component';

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
  readonly cursor = signal('');
  readonly hasMore = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly keyword = signal('');
  readonly restoringId = signal('');
  private searchTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    this.load(true);
  }

  load(reset = true): void {
    if (reset) {
      this.cursor.set('');
      this.loading.set(true);
    } else {
      this.loadingMore.set(true);
    }
    this.api
      .listTrash({
        pageSize: 12,
        search: this.keyword().trim(),
        cursor: reset ? undefined : this.cursor(),
      })
      .subscribe({
        next: (res) => {
          this.spaces.set(reset ? res.items : [...this.spaces(), ...res.items]);
          this.cursor.set(res.cursor);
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
    this.load(false);
  }

  onSearch(value: string): void {
    this.keyword.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(true), 500);
  }

  /** 只有空间管理员（OWNER）或系统管理员可以恢复；共享成员只读 */
  canRestore(space: Space): boolean {
    return space.myRole === 'OWNER' || !!space.isAdminView;
  }

  restore(space: Space): void {
    if (!this.canRestore(space)) {
      this.toast.error('只有空间管理员或系统管理员可以恢复');
      return;
    }
    if (this.restoringId()) return;
    this.restoringId.set(space.id);
    this.api.restoreSpace(space.id).subscribe({
      next: () => {
        this.restoringId.set('');
        this.toast.success(`已恢复空间「${space.name}」`);
        this.spaces.update((items) => items.filter((s) => s.id !== space.id));
      },
      error: (err) => {
        this.restoringId.set('');
        this.toast.error(apiError(err));
      },
    });
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }
}
