import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { PublicVote, VoteSource } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { vOptional } from '../../core/validation';

@Component({
  selector: 'app-public-vote-page',
  imports: [RouterLink],
  templateUrl: './public-vote-page.html',
  styleUrl: './public-vote-page.scss',
})
export class PublicVotePage {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);

  readonly vote = signal<PublicVote | null>(null);
  readonly selected = signal('');
  readonly userId = signal('');
  readonly recipeId = signal('');
  readonly note = signal('');
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly submitted = signal(false);
  private readonly token = this.route.snapshot.queryParamMap.get('token') ?? '';

  readonly availableRecipes = computed(() =>
    this.vote()?.options.find((option) => option.id === this.selected())?.recipes ?? [],
  );

  constructor() {
    this.load();
  }

  load(): void {
    if (!this.token) {
      this.error.set('链接缺少 token，请使用邮件中的完整链接');
      this.loading.set(false);
      return;
    }
    this.api.getVotePublic(this.token, this.userId() || undefined).subscribe({
      next: (vote) => {
        this.vote.set(vote);
        if (vote.myChoice) {
          this.selected.set(vote.myChoice.dishId);
          this.recipeId.set(vote.myChoice.recipeId ?? '');
          this.note.set(vote.myChoice.note ?? '');
          this.submitted.set(true);
        }
        this.loading.set(false);
      },
      error: (err) => {
        this.error.set(apiError(err));
        this.loading.set(false);
      },
    });
  }

  onIdentityChange(value: string): void {
    this.userId.set(value);
    this.submitted.set(false);
    if (value) this.load();
  }

  formatDateTime(value: string): string {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  onDishChange(value: string): void {
    this.selected.set(value);
    this.recipeId.set('');
  }

  submit(source: VoteSource): void {
    const vote = this.vote();
    if (!vote || vote.status !== 'OPEN' || this.busy()) return;
    if (!this.userId()) {
      this.toast.error('请选择你的身份，投票不能匿名');
      return;
    }
    let dishId = this.selected();
    if (source === 'WHEEL') {
      dishId = vote.options[Math.floor(Math.random() * vote.options.length)]?.id ?? '';
      this.selected.set(dishId);
      this.recipeId.set('');
    }
    if (!dishId) {
      this.toast.error('请先选择一道菜');
      return;
    }
    const noteErr = vOptional(this.note(), '投票备注', 200);
    if (noteErr) {
      this.toast.error(noteErr);
      return;
    }
    this.busy.set(true);
    this.api
      .submitPublicVoteResult(this.token, {
        dishId,
        source,
        recipeId: this.recipeId() || undefined,
        note: this.note().trim(),
        userId: this.userId(),
      })
      .subscribe({
        next: (updated) => {
          this.busy.set(false);
          this.vote.set(updated);
          this.submitted.set(true);
          this.toast.success('实名选择已提交，发起人会收到带链接的通知邮件');
        },
        error: (err) => {
          this.busy.set(false);
          this.toast.error(apiError(err));
        },
      });
  }
}
