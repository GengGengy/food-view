import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';

/** 后端尚未实现的模块统一占位页（保留路由与入口，待后端完成后替换为真实页面） */
@Component({
  selector: 'app-space-placeholder-page',
  template: `
    <div class="card" style="padding: 36px 20px; text-align: center">
      <span class="badge gray">后端开发中</span>
      <h3 style="margin-top: 14px">{{ title() }}</h3>
      <p class="muted">该模块的后端接口尚未实现，前端已预留页面与入口，待后端完成后接入联调。</p>
    </div>
  `,
  styles: [':host { display: block; }'],
})
export class SpacePlaceholderPage {
  readonly title = signal(inject(ActivatedRoute).snapshot.data['title'] ?? '功能开发中');
}
