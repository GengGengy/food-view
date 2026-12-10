import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';

/** 全站统一顶栏：品牌、管理员入口、我的、退出。邮箱不再展示在顶栏。 */
@Component({
  selector: 'app-topbar',
  imports: [RouterLink],
  templateUrl: './topbar.component.html',
  styleUrl: './topbar.component.scss',
})
export class TopbarComponent {
  readonly auth = inject(AuthService);
  readonly label = input('今天吃什么');
  readonly showAdminLink = input(true);
}
