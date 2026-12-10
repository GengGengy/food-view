import { Component, computed, inject, signal } from '@angular/core';
import { apiError, ApiService } from '../../core/api.service';
import { Category, Dish, Recipe } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vOptional, vRequired, vUrl } from '../../core/validation';
import { SpaceContext } from '../space-context.service';

interface DishDraft {
  id?: string;
  categoryId: string;
  name: string;
  description: string;
  imageUrl: string;
  tags: string;
  recipeIds: string[];
}

@Component({
  selector: 'app-dishes-page',
  imports: [],
  templateUrl: './dishes-page.html',
  styleUrl: './dishes-page.scss',
})
export class DishesPage {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  readonly ctx = inject(SpaceContext);

  readonly categories = signal<Category[]>([]);
  readonly dishes = signal<Dish[]>([]);
  readonly recipes = signal<Recipe[]>([]);
  readonly selected = signal('');
  readonly keyword = signal('');
  readonly loading = signal(true);
  readonly newCategory = signal('');
  readonly editingCategory = signal<{ id: string; name: string } | null>(null);
  readonly showDish = signal(false);
  readonly dishDraft = signal<DishDraft>(this.emptyDraft());
  readonly fieldErrors = signal<FieldErrors>({});
  readonly categoryError = signal('');

  readonly visibleDishes = computed(() => {
    const category = this.selected();
    const kw = this.keyword().trim().toLowerCase();
    return this.dishes().filter((dish) => {
      if (category && dish.categoryId !== category) return false;
      if (!kw) return true;
      return (
        dish.name.toLowerCase().includes(kw) ||
        dish.description.toLowerCase().includes(kw) ||
        dish.tags.some((tag) => tag.toLowerCase().includes(kw))
      );
    });
  });

  constructor() {
    this.load();
  }

  load(): void {
    const id = this.ctx.spaceId();
    this.api.listCategories(id).subscribe({
      next: (categories) => {
        this.categories.set(categories);
        if (!this.selected() && categories.length) this.selected.set(categories[0].id);
      },
      error: (err) => this.toast.error(apiError(err)),
    });
    this.api.listRecipes(id).subscribe({
      next: (recipes) => this.recipes.set(recipes),
      error: (err) => this.toast.error(apiError(err)),
    });
    this.api.listDishes(id).subscribe({
      next: (dishes) => {
        this.dishes.set(dishes);
        this.loading.set(false);
      },
      error: (err) => {
        this.toast.error(apiError(err));
        this.loading.set(false);
      },
    });
  }

  clearError(field: string): void {
    this.fieldErrors.update((errors) => {
      if (!errors[field]) return errors;
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }

  addCategory(): void {
    const name = this.newCategory().trim();
    const error = vRequired(name, '分类名称', 20);
    this.categoryError.set(error ?? '');
    if (error) return;
    if (this.categories().some((c) => c.name === name)) {
      this.categoryError.set('分类名称已存在');
      return;
    }
    this.api.createCategory(this.ctx.spaceId(), name).subscribe({
      next: (category) => {
        this.categories.update((items) => [...items, category]);
        this.selected.set(category.id);
        this.newCategory.set('');
        this.categoryError.set('');
        this.toast.success('分类已添加');
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  saveCategory(): void {
    const draft = this.editingCategory();
    if (!draft) return;
    const error = vRequired(draft.name, '分类名称', 20) ??
      (this.categories().some((c) => c.id !== draft.id && c.name === draft.name.trim()) ? '分类名称已存在' : null);
    if (error) {
      this.toast.error(error);
      return;
    }
    this.api.renameCategory(draft.id, draft.name.trim()).subscribe({
      next: (updated) => {
        this.categories.update((items) => items.map((c) => (c.id === updated.id ? updated : c)));
        this.editingCategory.set(null);
        this.toast.success('分类已更新');
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  deleteCategory(category: Category): void {
    if (!window.confirm(`删除分类「${category.name}」会同时删除其中的菜品，确定继续吗？`)) return;
    this.api.deleteCategory(category.id).subscribe({
      next: () => {
        this.toast.success('分类已删除');
        if (this.selected() === category.id) this.selected.set('');
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  openDish(dish?: Dish): void {
    this.fieldErrors.set({});
    this.dishDraft.set(
      dish
        ? {
            id: dish.id,
            categoryId: dish.categoryId,
            name: dish.name,
            description: dish.description,
            imageUrl: dish.imageUrl,
            tags: dish.tags.join(' '),
            recipeIds: [...(dish.recipeIds ?? [])],
          }
        : { ...this.emptyDraft(), categoryId: this.selected() || this.categories()[0]?.id || '' },
    );
    this.showDish.set(true);
  }

  saveDish(): void {
    const draft = this.dishDraft();
    const errors = validate({
      categoryId: vRequired(draft.categoryId, '所属分类'),
      name: vRequired(draft.name, '菜名', 40),
      description: vOptional(draft.description, '描述', 300),
      imageUrl: vUrl(draft.imageUrl, '图片链接'),
      tags: vOptional(draft.tags, '标签', 200),
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) return;
    const body: Partial<Dish> = {
      categoryId: draft.categoryId,
      name: draft.name.trim(),
      description: draft.description.trim(),
      imageUrl: draft.imageUrl.trim(),
      tags: draft.tags.split(/[,，\s]+/).filter(Boolean),
      recipeIds: draft.recipeIds,
    };
    const request$ = draft.id
      ? this.api.updateDish(draft.id, body)
      : this.api.createDish(this.ctx.spaceId(), body);
    request$.subscribe({
      next: () => {
        this.toast.success(draft.id ? '菜品已更新' : '菜品已添加');
        this.showDish.set(false);
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  deleteDish(dish: Dish): void {
    if (!window.confirm(`确定删除「${dish.name}」吗？相关菜谱也会删除。`)) return;
    this.api.deleteDish(dish.id).subscribe({
      next: () => {
        this.toast.success('菜品已删除');
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  categoryName(id: string): string {
    return this.categories().find((c) => c.id === id)?.name ?? '未分类';
  }

  recipeNames(ids: string[]): string {
    if (!ids?.length) return '未绑定菜谱';
    return ids.map((id) => this.recipes().find((r) => r.id === id)?.title ?? '菜谱已删除').join('、');
  }

  toggleRecipe(id: string, checked: boolean): void {
    this.dishDraft.update((draft) => ({
      ...draft,
      recipeIds: checked ? [...draft.recipeIds, id] : draft.recipeIds.filter((item) => item !== id),
    }));
  }

  private emptyDraft(): DishDraft {
    return { categoryId: '', name: '', description: '', imageUrl: '', tags: '', recipeIds: [] };
  }
}
