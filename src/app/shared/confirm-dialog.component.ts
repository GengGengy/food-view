import { Component, HostListener, inject } from '@angular/core';
import { ConfirmService } from '../core/confirm.service';

/** 全站统一确认弹窗，挂载在 App 根组件，样式复用全局 .modal-backdrop / .modal */
@Component({
  selector: 'app-confirm-dialog',
  imports: [],
  template: `
    @if (confirm.state(); as state) {
      <div class="modal-backdrop" (click)="confirm.reject()">
        <div class="modal confirm-modal" role="alertdialog" aria-modal="true" (click)="$event.stopPropagation()">
          <h2>{{ state.options.title }}</h2>
          <p>{{ state.options.message }}</p>
          <div class="btn-row" style="justify-content: flex-end">
            <button type="button" class="btn ghost" (click)="confirm.reject()">
              {{ state.options.cancelText || '取消' }}
            </button>
            <button
              type="button"
              class="btn"
              [class.danger]="state.options.danger !== false"
              [class.primary]="state.options.danger === false"
              (click)="confirm.accept()"
            >
              {{ state.options.confirmText || '确定' }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class ConfirmDialogComponent {
  readonly confirm = inject(ConfirmService);

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.confirm.state()) this.confirm.reject();
  }
}
