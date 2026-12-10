import { Component, computed, input } from '@angular/core';
import { avatarGradient, avatarInitial } from '../core/avatar.util';

/** 通用用户头像：按名称实时生成，本系统不存任何图片 */
@Component({
  selector: 'app-avatar',
  template: `
    <span
      class="avatar"
      [style.background]="gradient()"
      [style.width.px]="size()"
      [style.height.px]="size()"
      [style.font-size.px]="size() * 0.36"
      [attr.aria-label]="name()"
      [title]="name()"
    >{{ initial() }}</span>
  `,
  styles: [
    `
      :host { display: inline-flex; flex-shrink: 0; }
      .avatar {
        display: inline-grid; place-items: center; border-radius: 50%; color: #fff;
        font-weight: 800; line-height: 1; letter-spacing: 0; user-select: none;
        box-shadow: 0 2px 6px rgba(60, 45, 30, .18); flex-shrink: 0;
      }
    `,
  ],
})
export class AvatarComponent {
  readonly name = input('');
  readonly size = input(32);
  readonly initial = computed(() => avatarInitial(this.name()));
  readonly gradient = computed(() => avatarGradient(this.name()));
}
