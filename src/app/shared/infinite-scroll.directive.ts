import { AfterViewInit, Directive, ElementRef, NgZone, OnDestroy, inject, input, output } from '@angular/core';

/**
 * 滚动分页：当宿主元素（通常是「加载更多」占位）滚动进入视口时触发 loadMore 事件。
 * 配合后端分页接口使用，实现触底自动加载；按钮仍保留作为手动兜底。
 */
@Directive({
  selector: '[appInfiniteScroll]',
})
export class InfiniteScrollDirective implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private zone = inject(NgZone);

  readonly appInfiniteScroll = output<void>();
  readonly disabled = input(false);

  private observer?: IntersectionObserver;

  ngAfterViewInit(): void {
    if (typeof IntersectionObserver === 'undefined') return;
    this.zone.runOutsideAngular(() => {
      this.observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting) && !this.disabled()) {
            this.zone.run(() => this.appInfiniteScroll.emit());
          }
        },
        { rootMargin: '160px' },
      );
      this.observer.observe(this.host.nativeElement);
    });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }
}
