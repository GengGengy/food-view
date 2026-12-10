import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';

/** 下拉选项：value 为空字符串表示「不选择 / 全部」这类空值项 */
export interface SelectOption {
  value: string;
  label: string;
  /** 次要说明，展示在右侧或下方 */
  hint?: string;
  /** 分组名（如「基础食品」「调料」） */
  group?: string;
}

/**
 * 全局统一的下拉选择：
 * - 支持搜索过滤；
 * - 选项过多时列表内滚动分页（每次 pageSize 条，滚到底自动加载下一批）；
 * - 面板使用 fixed 定位，避免被弹窗/卡片 overflow 裁剪；
 * - 支持空值项（emptyLabel）、禁用、校验红框。
 */
@Component({
  selector: 'app-select',
  templateUrl: './select.component.html',
  styleUrl: './select.component.scss',
})
export class SelectComponent implements AfterViewInit, OnDestroy {
  readonly options = input<SelectOption[]>([]);
  readonly value = input('');
  readonly placeholder = input('请选择');
  /** 传入非空字符串时，列表顶部会出现一个值为 '' 的选项 */
  readonly emptyLabel = input('');
  readonly searchPlaceholder = input('搜索…');
  readonly disabled = input(false);
  readonly invalid = input(false);
  readonly searchable = input(true);
  readonly pageSize = input(10);
  readonly ariaLabel = input('下拉选择');
  readonly valueChange = output<string>();

  readonly open = signal(false);
  readonly keyword = signal('');
  readonly visibleCount = signal(10);
  readonly panelTop = signal(0);
  readonly panelLeft = signal(0);
  readonly panelWidth = signal(220);
  readonly panelBottom = signal(0);
  readonly openUp = signal(false);
  readonly panelMaxHeight = signal(300);

  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly control = viewChild<ElementRef<HTMLElement>>('control');
  private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('search');
  /** 页面滚动时关闭面板；下拉列表自身的滚动要忽略，否则无法下滑分页 */
  private readonly onAnyScroll = (event: Event) => {
    const target = event.target as Node | null;
    if (target && this.host.nativeElement.contains(target)) return;
    this.close();
  };
  private scrollBound = false;

  readonly selectedLabel = computed(() => {
    const value = this.value();
    if (value === '') return this.emptyLabel() || this.placeholder();
    return this.options().find((option) => option.value === value)?.label ?? this.placeholder();
  });

  readonly hasSelection = computed(() => {
    const value = this.value();
    if (value === '') return !!this.emptyLabel();
    return this.options().some((option) => option.value === value);
  });

  readonly filtered = computed(() => {
    const keyword = this.keyword().trim().toLowerCase();
    if (!keyword) return this.options();
    return this.options().filter(
      (option) =>
        option.label.toLowerCase().includes(keyword) ||
        (option.hint ?? '').toLowerCase().includes(keyword) ||
        (option.group ?? '').toLowerCase().includes(keyword),
    );
  });

  readonly visible = computed(() => this.filtered().slice(0, this.visibleCount()));
  readonly hasMore = computed(() => this.visibleCount() < this.filtered().length);

  ngAfterViewInit(): void {
    this.bindScroll();
  }

  ngOnDestroy(): void {
    if (this.scrollBound) {
      window.removeEventListener('scroll', this.onAnyScroll, true);
    }
  }

  private bindScroll(): void {
    if (this.scrollBound) return;
    window.addEventListener('scroll', this.onAnyScroll, true);
    this.scrollBound = true;
  }

  toggle(): void {
    if (this.disabled()) return;
    if (this.open()) {
      this.close();
      return;
    }
    this.openPanel();
  }

  openPanel(): void {
    if (this.disabled() || this.open()) return;
    this.keyword.set('');
    this.visibleCount.set(this.pageSize());
    this.open.set(true);
    // 面板渲染后再定位和聚焦
    setTimeout(() => {
      this.position();
      this.searchInput()?.nativeElement.focus();
    });
  }

  close(): void {
    if (this.open()) this.open.set(false);
  }

  onKeyword(value: string): void {
    this.keyword.set(value);
    this.visibleCount.set(this.pageSize());
  }

  onScroll(event: Event): void {
    const el = event.target as HTMLElement;
    if (!this.hasMore()) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 24) {
      this.visibleCount.update((count) => count + this.pageSize());
    }
  }

  choose(option: SelectOption): void {
    this.valueChange.emit(option.value);
    this.close();
  }

  chooseEmpty(): void {
    this.valueChange.emit('');
    this.close();
  }

  showGroup(index: number): boolean {
    const list = this.visible();
    const current = list[index];
    if (!current?.group) return false;
    return index === 0 || list[index - 1]?.group !== current.group;
  }

  keydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      this.close();
      event.stopPropagation();
    } else if (event.key === 'ArrowDown' && !this.open()) {
      event.preventDefault();
      this.openPanel();
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.open()) return;
    const target = event.target as Node | null;
    if (target && !this.host.nativeElement.contains(target)) this.close();
  }

  @HostListener('window:resize')
  onResize(): void {
    if (this.open()) this.close();
  }

  private position(): void {
    const rect = this.control()?.nativeElement.getBoundingClientRect();
    if (!rect) return;
    const margin = 6;
    const preferred = 300;
    const spaceBelow = window.innerHeight - rect.bottom - margin * 2;
    const spaceAbove = rect.top - margin * 2;
    const openUp = spaceBelow < 200 && spaceAbove > spaceBelow;
    this.openUp.set(openUp);
    const width = Math.min(Math.max(rect.width, 200), window.innerWidth - 16);
    this.panelWidth.set(width);
    this.panelLeft.set(Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)));
    this.panelMaxHeight.set(Math.max(160, Math.min(preferred, openUp ? spaceAbove : spaceBelow)));
    if (openUp) {
      this.panelBottom.set(window.innerHeight - rect.top + margin);
      this.panelTop.set(0);
    } else {
      this.panelTop.set(rect.bottom + margin);
      this.panelBottom.set(0);
    }
  }
}
