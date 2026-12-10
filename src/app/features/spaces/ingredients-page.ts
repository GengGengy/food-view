import { Component, computed, inject, signal } from '@angular/core';
import { apiError, ApiService } from '../../core/api.service';
import { IngredientItem, IngredientKind } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vRequired } from '../../core/validation';
import { SpaceContext } from '../space-context.service';

interface IngredientDraft {
  id?: string;
  name: string;
  kind: IngredientKind;
  defaultUnit: string;
}

@Component({
  selector: 'app-ingredients-page',
  imports: [],
  templateUrl: './ingredients-page.html',
  styleUrl: './ingredients-page.scss',
})
export class IngredientsPage {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  readonly ctx = inject(SpaceContext);

  readonly items = signal<IngredientItem[]>([]);
  readonly filter = signal<'ALL' | IngredientKind>('ALL');
  readonly keyword = signal('');
  readonly showEditor = signal(false);
  readonly draft = signal<IngredientDraft>(this.emptyDraft());
  readonly fieldErrors = signal<FieldErrors>({});

  readonly visibleItems = computed(() => {
    const filter = this.filter();
    const kw = this.keyword().trim().toLowerCase();
    return this.items().filter((item) => {
      if (filter !== 'ALL' && item.kind !== filter) return false;
      return !kw || item.name.toLowerCase().includes(kw);
    });
  });

  constructor() {
    this.load();
  }

  load(): void {
    this.api.listIngredients(this.ctx.spaceId()).subscribe({
      next: (items) => this.items.set(items),
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  openEditor(item?: IngredientItem): void {
    this.fieldErrors.set({});
    this.draft.set(
      item
        ? { id: item.id, name: item.name, kind: item.kind, defaultUnit: item.defaultUnit }
        : this.emptyDraft(),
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
      defaultUnit: vRequired(draft.defaultUnit, '默认单位', 20),
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) return;
    const spaceId = this.ctx.spaceId();
    const request$ = draft.id
      ? this.api.updateIngredient(draft.id, {
          name: draft.name.trim(),
          kind: draft.kind,
          defaultUnit: draft.defaultUnit.trim() || '份',
        })
      : this.api.createIngredient(spaceId, draft.name, draft.kind, draft.defaultUnit);
    request$.subscribe({
      next: () => {
        this.toast.success(draft.id ? '已更新' : '已添加');
        this.showEditor.set(false);
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  remove(item: IngredientItem): void {
    if (!window.confirm(`删除「${item.name}」？菜谱中引用它的明细也会移除。`)) return;
    this.api.deleteIngredient(item.id).subscribe({
      next: () => {
        this.toast.success('已删除');
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  count(kind: IngredientKind): number {
    return this.items().filter((item) => item.kind === kind).length;
  }

  private emptyDraft(): IngredientDraft {
    return { name: '', kind: 'FOOD', defaultUnit: '' };
  }
}
