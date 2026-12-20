import { Injectable, signal } from '@angular/core';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  /** 默认 true（危险操作红色按钮）；false 时使用主色按钮 */
  danger?: boolean;
}

interface ConfirmState {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
}

/** 全局确认弹窗服务：替代 window.confirm，统一使用全局 modal 样式 */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private readonly _state = signal<ConfirmState | null>(null);
  readonly state = this._state.asReadonly();

  confirm(options: ConfirmOptions): Promise<boolean> {
    const existing = this._state();
    if (existing) {
      existing.resolve(false);
      this._state.set(null);
    }
    return new Promise<boolean>((resolve) => {
      this._state.set({ options, resolve });
    });
  }

  accept(): void {
    const current = this._state();
    if (!current) return;
    this._state.set(null);
    current.resolve(true);
  }

  reject(): void {
    const current = this._state();
    if (!current) return;
    this._state.set(null);
    current.resolve(false);
  }
}
