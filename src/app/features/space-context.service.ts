import { Injectable, computed, signal } from '@angular/core';
import { Space } from '../core/models';

/** 在 SpaceShell 上提供，子路由页面共享当前空间与权限信息 */
@Injectable()
export class SpaceContext {
  readonly space = signal<Space | null>(null);
  readonly spaceId = computed(() => this.space()?.id ?? '');
  readonly canManage = computed(() => !!this.space()?.canManage);
  readonly isOwner = computed(() => this.space()?.myRole === 'OWNER');
}
