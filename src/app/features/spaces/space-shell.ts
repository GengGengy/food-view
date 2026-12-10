import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { apiError, ApiService } from '../../core/api.service';
import { ToastService } from '../../core/toast.service';
import { AvatarComponent } from '../../shared/avatar.component';
import { TopbarComponent } from '../../shared/topbar.component';
import { SpaceContext } from '../space-context.service';

@Component({
  selector: 'app-space-shell',
  providers: [SpaceContext],
  imports: [RouterLink, RouterLinkActive, RouterOutlet, TopbarComponent, AvatarComponent],
  templateUrl: './space-shell.html',
  styleUrl: './space-shell.scss',
})
export class SpaceShell {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private api = inject(ApiService);
  private toast = inject(ToastService);
  readonly ctx = inject(SpaceContext);

  readonly loading = signal(true);

  constructor() {
    const spaceId = this.route.snapshot.paramMap.get('spaceId') ?? '';
    this.api.getSpace(spaceId).subscribe({
      next: (space) => {
        this.ctx.space.set(space);
        this.loading.set(false);
      },
      error: (err) => {
        this.toast.error(apiError(err));
        void this.router.navigate(['/spaces']);
      },
    });
  }

  tab(name: string): string[] {
    return ['/spaces', this.ctx.spaceId(), name];
  }
}
