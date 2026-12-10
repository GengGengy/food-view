import { Component, OnInit, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { MessageService } from '../core/message.service';
import { AvatarComponent } from './avatar.component';

/** 全站统一顶栏：图标返回首页；页面标题显示在图标右侧；消息、我的、退出。 */
@Component({
  selector: 'app-topbar',
  imports: [RouterLink, AvatarComponent],
  templateUrl: './topbar.component.html',
  styleUrl: './topbar.component.scss',
})
export class TopbarComponent implements OnInit {
  readonly auth = inject(AuthService);
  readonly messages = inject(MessageService);
  /** 页面标题；首页传空字符串（不显示标题/描述） */
  readonly title = input('');
  /** 返回路径；非空时在标题左侧显示返回按钮 */
  readonly back = input('');
  readonly showAdminLink = input(true);

  ngOnInit(): void {
    this.messages.refreshUnread();
  }
}
