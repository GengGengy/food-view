import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { apiError, ApiService } from '../../core/api.service';
import { IngredientItem, IngredientKind, Unit } from '../../core/models';
import { ConfirmService } from '../../core/confirm.service';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vRequired } from '../../core/validation';
import { SpaceContext } from '../space-context.service';

interface IngredientDraft {
  id?: string;
  name: string;
  kind: IngredientKind;
  unitId: string;
}

import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';
import { SelectComponent, SelectOption } from '../../shared/select.component';

@Component({
  selector: 'app-ingredients-page',
  imports: [InfiniteScrollDirective, SelectComponent],
  templateUrl: './ingredients-page.html',
  styleUrl: './ingredients-page.scss',
})
export class IngredientsPage implements OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private confirmDialog = inject(ConfirmService);
  readonly ctx = inject(SpaceContext);

  readonly items = signal<IngredientItem[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly hasMore = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly filter = signal<'ALL' | IngredientKind>('ALL');
  readonly keyword = signal('');
  readonly showEditor = signal(false);
  readonly draft = signal<IngredientDraft>(this.emptyDraft());
  readonly fieldErrors = signal<FieldErrors>({});

  readonly units = signal<Unit[]>([]);
  readonly unitsLoading = signal(true);
  readonly unitNameDraft = signal('');
  readonly unitKindDraft = signal<IngredientKind | 'ALL'>('ALL');
  readonly unitError = signal('');
  readonly savingIngredient = signal(false);
  readonly deletingIngredientId = signal('');
  readonly addingUnit = signal(false);
  readonly deletingUnitId = signal('');
  private searchTimer?: ReturnType<typeof setTimeout>;

  readonly kindOptions: SelectOption[] = [
    { value: 'FOOD', label: '基础食品' },
    { value: 'SEASONING', label: '调料' },
  ];

  readonly unitKindOptions: SelectOption[] = [
    { value: 'ALL', label: '通用' },
    { value: 'FOOD', label: '基础食品' },
    { value: 'SEASONING', label: '调料' },
  ];

  readonly unitSelectOptions = computed<SelectOption[]>(() =>
    this.units().map((unit) => ({
      value: unit.id,
      label: unit.name,
      hint: unit.kind === 'ALL' ? '通用' : unit.kind === 'FOOD' ? '食品' : '调料',
    })),
  );

  constructor() {
    this.load(true);
    this.loadUnits();
  }

  load(reset = true): void {
    if (reset) {
      this.page.set(1);
      this.loading.set(true);
    } else {
      this.loadingMore.set(true);
    }
    const kind: IngredientKind | undefined = this.filter() === 'ALL' ? undefined : (this.filter() as IngredientKind);
    this.api
      .listIngredients(this.ctx.spaceId(), {
        page: this.page(),
        pageSize: 18,
        search: this.keyword().trim(),
        kind,
      })
      .subscribe({
        next: (res) => {
          this.items.set(reset ? res.items : [...this.items(), ...res.items]);
          this.total.set(res.total);
          this.hasMore.set(res.hasMore);
          this.loading.set(false);
          this.loadingMore.set(false);
        },
        error: (err) => {
          this.toast.error(apiError(err));
          this.loading.set(false);
          this.loadingMore.set(false);
        },
      });
  }

  loadMore(): void {
    if (!this.hasMore() || this.loadingMore()) return;
    this.page.update((p) => p + 1);
    this.load(false);
  }

  setFilter(value: 'ALL' | IngredientKind): void {
    this.filter.set(value);
    this.load(true);
  }

  onSearch(value: string): void {
    this.keyword.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(true), 300);
  }

  loadUnits(): void {
    this.unitsLoading.set(true);
    this.api.listUnits({ page: 1, pageSize: 200 }).subscribe({
      next: (res) => {
        this.units.set(res.items);
        this.unitsLoading.set(false);
      },
      error: (err) => {
        this.unitsLoading.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  // ---------- 食材 ----------
  openEditor(item?: IngredientItem): void {
    this.fieldErrors.set({});
    this.draft.set(
      item
        ? { id: item.id, name: item.name, kind: item.kind, unitId: item.unitId }
        : { ...this.emptyDraft(), unitId: this.units()[0]?.id ?? '' },
    );
    this.showEditor.set(true);
  }

  clearError(field: string): void {
    this.fieldErrors.update((errors) => {
      if (!errors[field]) return errors;
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }

  save(): void {
    const draft = this.draft();
    const errors = validate({
      name: vRequired(draft.name, '名称', 30),
      unitId: vRequired(draft.unitId, '默认单位'),
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) return;
    if (this.savingIngredient()) return;
    this.savingIngredient.set(true);
    const spaceId = this.ctx.spaceId();
    const request$ = draft.id
      ? this.api.updateIngredient(draft.id, { name: draft.name.trim(), kind: draft.kind, unitId: draft.unitId })
      : this.api.createIngredient(spaceId, draft.name, draft.kind, draft.unitId);
    request$.subscribe({
      next: () => {
        this.savingIngredient.set(false);
        this.toast.success(draft.id ? '已更新' : '已添加');
        this.showEditor.set(false);
        this.load(true);
      },
      error: (err) => {
        this.savingIngredient.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  async remove(item: IngredientItem): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: '删除食材',
      message: `删除「${item.name}」？菜谱中引用它的明细也会移除。`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    if (this.deletingIngredientId()) return;
    this.deletingIngredientId.set(item.id);
    this.api.deleteIngredient(item.id).subscribe({
      next: () => {
        this.deletingIngredientId.set('');
        this.toast.success('已删除');
        this.items.update((list) => list.filter((i) => i.id !== item.id));
        this.total.update((t) => Math.max(0, t - 1));
      },
      error: (err) => {
        this.deletingIngredientId.set('');
        this.toast.error(apiError(err));
      },
    });
  }

  // ---------- 单位 ----------
  addUnit(): void {
    const name = this.unitNameDraft().trim();
    const error = vRequired(name, '单位名称', 12);
    this.unitError.set(error ?? '');
    if (error) return;
    if (this.addingUnit()) return;
    this.addingUnit.set(true);
    this.api.createUnit(name, this.unitKindDraft()).subscribe({
      next: () => {
        this.addingUnit.set(false);
        this.unitNameDraft.set('');
        this.unitError.set('');
        this.toast.success('单位已添加');
        this.loadUnits();
      },
      error: (err) => {
        this.addingUnit.set(false);
        this.unitError.set(apiError(err));
      },
    });
  }

  async removeUnit(unit: Unit): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: '删除单位',
      message: `删除单位「${unit.name}」？`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    if (this.deletingUnitId()) return;
    this.deletingUnitId.set(unit.id);
    this.api.deleteUnit(unit.id).subscribe({
      next: () => {
        this.deletingUnitId.set('');
        this.toast.success('单位已删除');
        this.loadUnits();
      },
      error: (err) => {
        this.deletingUnitId.set('');
        this.toast.error(apiError(err));
      },
    });
  }

  private emptyDraft(): IngredientDraft {
    return { name: '', kind: 'FOOD', unitId: '' };
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }
}
