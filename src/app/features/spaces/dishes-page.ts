import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { apiError, ApiService } from '../../core/api.service';
import { Category, Dish, DishInput, IngredientItem, RecipeInput, Unit } from '../../core/models';
import { ConfirmService } from '../../core/confirm.service';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vInt, vNumber, vOptional, vRequired } from '../../core/validation';
import { SpaceContext } from '../space-context.service';

interface RecipeRow {
  itemId: string;
  quantity: number;
  unitId: string;
}

interface RecipeDraft {
  id?: string;
  title: string;
  note: string;
  steps: string;
  minutes: number;
  servings: number;
  rows: RecipeRow[];
}

interface DishDraft {
  id?: string;
  categoryId: string;
  name: string;
  description: string;
  tags: string;
  recipes: RecipeDraft[];
}

import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';
import { SelectComponent, SelectOption } from '../../shared/select.component';

@Component({
  selector: 'app-dishes-page',
  imports: [InfiniteScrollDirective, SelectComponent],
  templateUrl: './dishes-page.html',
  styleUrl: './dishes-page.scss',
})
export class DishesPage implements OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private confirmDialog = inject(ConfirmService);
  readonly ctx = inject(SpaceContext);

  readonly categories = signal<Category[]>([]);
  readonly dishes = signal<Dish[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly hasMore = signal(false);
  readonly ingredients = signal<IngredientItem[]>([]);
  readonly units = signal<Unit[]>([]);
  readonly selected = signal('');
  readonly keyword = signal('');
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly newCategory = signal('');
  readonly editingCategory = signal<{ id: string; name: string } | null>(null);
  readonly showDish = signal(false);
  readonly dishDraft = signal<DishDraft>(this.emptyDraft());
  readonly fieldErrors = signal<FieldErrors>({});
  readonly categoryError = signal('');
  readonly categoryBusy = signal(false);
  readonly deletingCategoryId = signal('');
  readonly openingDishId = signal('');
  readonly dishSaving = signal(false);
  readonly deletingDishId = signal('');
  private searchTimer?: ReturnType<typeof setTimeout>;

  readonly categoryName = (id: string): string =>
    this.categories().find((c) => c.id === id)?.name ?? '未分类';

  readonly categoryOptions = computed<SelectOption[]>(() =>
    this.categories().map((category) => ({ value: category.id, label: category.name })),
  );
  readonly ingredientSelectOptions = computed<SelectOption[]>(() =>
    this.ingredients().map((item) => ({
      value: item.id,
      label: item.name,
      group: item.kind === 'FOOD' ? '基础食品' : '调料',
    })),
  );
  readonly unitSelectOptions = computed<SelectOption[]>(() =>
    this.units().map((unit) => ({ value: unit.id, label: unit.name })),
  );

  constructor() {
    this.loadMeta();
    this.loadDishes(true);
  }

  loadMeta(): void {
    const spaceId = this.ctx.spaceId();
    this.api.listCategories(spaceId, { page: 1, pageSize: 200 }).subscribe({
      next: (res) => {
        this.categories.set(res.items);
        if (!this.selected() && res.items.length) this.selected.set(res.items[0].id);
      },
      error: (err) => this.toast.error(apiError(err)),
    });
    this.api.listIngredients(spaceId, { page: 1, pageSize: 200 }).subscribe({
      next: (res) => this.ingredients.set(res.items),
      error: (err) => this.toast.error(apiError(err)),
    });
    this.api.listUnits({ page: 1, pageSize: 200 }).subscribe({
      next: (res) => this.units.set(res.items),
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  loadDishes(reset = true): void {
    if (reset) {
      this.page.set(1);
      this.loading.set(true);
    } else {
      this.loadingMore.set(true);
    }
    this.api
      .listDishes(this.ctx.spaceId(), {
        page: this.page(),
        pageSize: 12,
        search: this.keyword().trim(),
        categoryId: this.selected() || undefined,
      })
      .subscribe({
        next: (res) => {
          this.dishes.set(reset ? res.items : [...this.dishes(), ...res.items]);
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
    this.loadDishes(false);
  }

  selectCategory(id: string): void {
    this.selected.set(id);
    this.loadDishes(true);
  }

  onSearch(value: string): void {
    this.keyword.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.loadDishes(true), 300);
  }

  clearError(field: string): void {
    this.fieldErrors.update((errors) => {
      if (!errors[field]) return errors;
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }

  // ---------- 分类 ----------
  addCategory(): void {
    const name = this.newCategory().trim();
    const error = vRequired(name, '分类名称', 20);
    this.categoryError.set(error ?? '');
    if (error) return;
    if (this.categories().some((c) => c.name === name)) {
      this.categoryError.set('分类名称已存在');
      return;
    }
    if (this.categoryBusy()) return;
    this.categoryBusy.set(true);
    this.api.createCategory(this.ctx.spaceId(), name).subscribe({
      next: (category) => {
        this.categoryBusy.set(false);
        this.categories.update((items) => [...items, category]);
        this.selected.set(category.id);
        this.newCategory.set('');
        this.categoryError.set('');
        this.toast.success('分类已添加');
        this.loadDishes(true);
      },
      error: (err) => {
        this.categoryBusy.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  saveCategory(): void {
    const draft = this.editingCategory();
    if (!draft) return;
    const error =
      vRequired(draft.name, '分类名称', 20) ??
      (this.categories().some((c) => c.id !== draft.id && c.name === draft.name.trim()) ? '分类名称已存在' : null);
    if (error) {
      this.toast.error(error);
      return;
    }
    if (this.categoryBusy()) return;
    this.categoryBusy.set(true);
    this.api.renameCategory(draft.id, draft.name.trim()).subscribe({
      next: (updated) => {
        this.categoryBusy.set(false);
        this.categories.update((items) => items.map((c) => (c.id === updated.id ? updated : c)));
        this.editingCategory.set(null);
        this.toast.success('分类已更新');
      },
      error: (err) => {
        this.categoryBusy.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  async deleteCategory(category: Category): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: '删除分类',
      message: `删除分类「${category.name}」会同时删除其中的菜品与菜谱，确定继续吗？`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    if (this.deletingCategoryId()) return;
    this.deletingCategoryId.set(category.id);
    this.api.deleteCategory(category.id).subscribe({
      next: () => {
        this.deletingCategoryId.set('');
        this.toast.success('分类已删除');
        this.categories.update((items) => items.filter((c) => c.id !== category.id));
        if (this.selected() === category.id) {
          this.selected.set('');
          this.loadDishes(true);
        } else {
          this.loadDishes(true);
        }
      },
      error: (err) => {
        this.deletingCategoryId.set('');
        this.toast.error(apiError(err));
      },
    });
  }

  // ---------- 菜品 / 菜谱 ----------
  openDish(dish?: Dish): void {
    this.fieldErrors.set({});
    if (!dish) {
      this.dishDraft.set({ ...this.emptyDraft(), categoryId: this.selected() || this.categories()[0]?.id || '' });
      this.showDish.set(true);
      return;
    }
    if (this.openingDishId()) return;
    this.openingDishId.set(dish.id);
    this.api.listRecipesByDish(dish.id).subscribe({
      next: (recipes) => {
        this.openingDishId.set('');
        this.dishDraft.set({
          id: dish.id,
          categoryId: dish.categoryId,
          name: dish.name,
          description: dish.description,
          tags: dish.tags.join(' '),
          recipes: recipes.map((r) => ({
            id: r.id,
            title: r.title,
            note: r.note,
            steps: r.steps,
            minutes: r.minutes,
            servings: r.servings,
            rows: r.items.map((i) => ({ itemId: i.itemId, quantity: i.quantity, unitId: i.unitId })),
          })),
        });
        this.showDish.set(true);
      },
      error: (err) => {
        this.openingDishId.set('');
        this.toast.error(apiError(err));
      },
    });
  }

  patchDraft(patch: Partial<DishDraft>): void {
    this.dishDraft.update((draft) => ({ ...draft, ...patch }));
  }

  addRecipe(): void {
    this.patchDraft({ recipes: [...this.dishDraft().recipes, this.emptyRecipe()] });
  }

  removeRecipe(index: number): void {
    this.patchDraft({ recipes: this.dishDraft().recipes.filter((_, i) => i !== index) });
  }

  patchRecipe(index: number, patch: Partial<RecipeDraft>): void {
    this.patchDraft({
      recipes: this.dishDraft().recipes.map((recipe, i) => (i === index ? { ...recipe, ...patch } : recipe)),
    });
  }

  addRow(index: number): void {
    const recipes = this.dishDraft().recipes;
    const recipe = recipes[index];
    this.patchRecipe(index, { rows: [...recipe.rows, { itemId: '', quantity: 1, unitId: '' }] });
  }

  removeRow(recipeIndex: number, rowIndex: number): void {
    const recipe = this.dishDraft().recipes[recipeIndex];
    this.patchRecipe(recipeIndex, { rows: recipe.rows.filter((_, i) => i !== rowIndex) });
  }

  patchRow(recipeIndex: number, rowIndex: number, patch: Partial<RecipeRow>): void {
    const recipe = this.dishDraft().recipes[recipeIndex];
    this.patchRecipe(recipeIndex, {
      rows: recipe.rows.map((row, i) => (i === rowIndex ? { ...row, ...patch } : row)),
    });
  }

  onItemChange(recipeIndex: number, rowIndex: number, itemId: string): void {
    const item = this.ingredients().find((i) => i.id === itemId);
    this.patchRow(recipeIndex, rowIndex, { itemId, unitId: item?.unitId ?? '' });
  }

  unitName(unitId: string): string {
    return this.units().find((u) => u.id === unitId)?.name ?? '';
  }

  saveDish(): void {
    const draft = this.dishDraft();
    const errors: FieldErrors = validate({
      categoryId: vRequired(draft.categoryId, '所属分类'),
      name: vRequired(draft.name, '菜名', 40),
      description: vOptional(draft.description, '描述', 300),
      tags: vOptional(draft.tags, '标签', 200),
    });
    draft.recipes.forEach((recipe, ri) => {
      const prefix = `recipe-${ri}`;
      const titleError = vRequired(recipe.title, '菜谱标题', 40);
      if (titleError) errors[`${prefix}-title`] = titleError;
      const noteError = vOptional(recipe.note, '菜谱备注', 200);
      if (noteError) errors[`${prefix}-note`] = noteError;
      const minutesError = vInt(recipe.minutes, '耗时', 0, 10080, false);
      if (minutesError) errors[`${prefix}-minutes`] = minutesError;
      const servingsError = vInt(recipe.servings, '份量', 0, 99, false);
      if (servingsError) errors[`${prefix}-servings`] = servingsError;
      const validRows = recipe.rows.filter((row) => row.itemId && Number(row.quantity) > 0 && row.unitId);
      if (recipe.rows.length && validRows.length !== recipe.rows.length) {
        errors[`${prefix}-rows`] = '每行食材需选择食材、单位并填写大于 0 的数量';
      }
      recipe.rows.forEach((row, idx) => {
        if (!row.itemId && (row.quantity || row.unitId)) errors[`${prefix}-rows`] = '请为每行选择食材';
        const qtyError = vNumber(row.quantity, '数量', 0.001, 100000, true);
        if (row.itemId && qtyError) errors[`${prefix}-rows`] = qtyError;
        void idx;
      });
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) {
      this.toast.error('请检查表单中标红的字段');
      return;
    }
    if (this.dishSaving()) return;
    const body: DishInput = {
      categoryId: draft.categoryId,
      name: draft.name.trim(),
      description: draft.description.trim(),
      tags: draft.tags.split(/[,，\s]+/).filter(Boolean),
      recipes: draft.recipes.map<RecipeInput>((recipe) => ({
        id: recipe.id,
        title: recipe.title.trim(),
        note: recipe.note.trim(),
        steps: recipe.steps,
        minutes: Number(recipe.minutes) || 0,
        servings: Number(recipe.servings) || 0,
        items: recipe.rows
          .filter((row) => row.itemId && Number(row.quantity) > 0 && row.unitId)
          .map((row) => ({
            itemId: row.itemId,
            quantity: Number(row.quantity),
            unitId: row.unitId,
            unit: this.unitName(row.unitId),
          })),
      })),
    };
    const request$ = draft.id
      ? this.api.updateDish(draft.id, body)
      : this.api.createDish(this.ctx.spaceId(), body);
    this.dishSaving.set(true);
    request$.subscribe({
      next: () => {
        this.dishSaving.set(false);
        this.toast.success(draft.id ? '菜品已更新' : '菜品已添加');
        this.showDish.set(false);
        this.loadDishes(true);
      },
      error: (err) => {
        this.dishSaving.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  async deleteDish(dish: Dish): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: '删除菜品',
      message: `确定删除「${dish.name}」吗？其菜谱也会一并删除。`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    if (this.deletingDishId()) return;
    this.deletingDishId.set(dish.id);
    this.api.deleteDish(dish.id).subscribe({
      next: () => {
        this.deletingDishId.set('');
        this.toast.success('菜品已删除');
        this.dishes.update((items) => items.filter((d) => d.id !== dish.id));
        this.total.update((t) => Math.max(0, t - 1));
      },
      error: (err) => {
        this.deletingDishId.set('');
        this.toast.error(apiError(err));
      },
    });
  }

  private emptyRecipe(): RecipeDraft {
    return { title: '', note: '', steps: '', minutes: 0, servings: 0, rows: [{ itemId: '', quantity: 1, unitId: '' }] };
  }

  private emptyDraft(): DishDraft {
    return { categoryId: '', name: '', description: '', tags: '', recipes: [] };
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }
}
