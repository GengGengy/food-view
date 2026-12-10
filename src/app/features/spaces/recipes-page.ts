import { Component, inject, signal } from '@angular/core';
import { apiError, ApiService } from '../../core/api.service';
import { Dish, IngredientItem, Recipe } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vInt, vNumber, vOptional, vRequired } from '../../core/validation';
import { SpaceContext } from '../space-context.service';

interface RecipeRow {
  itemId: string;
  quantity: number;
  unit: string;
}

interface RecipeDraft {
  id?: string;
  title: string;
  description: string;
  rows: RecipeRow[];
  steps: string;
  minutes: number;
  servings: number;
}

@Component({
  selector: 'app-recipes-page',
  imports: [],
  templateUrl: './recipes-page.html',
  styleUrl: './recipes-page.scss',
})
export class RecipesPage {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  readonly ctx = inject(SpaceContext);

  readonly recipes = signal<Recipe[]>([]);
  readonly ingredients = signal<IngredientItem[]>([]);
  readonly dishes = signal<Dish[]>([]);
  readonly keyword = signal('');
  readonly showEditor = signal(false);
  readonly draft = signal<RecipeDraft>(this.emptyDraft());
  readonly fieldErrors = signal<FieldErrors>({});

  constructor() {
    this.load();
  }

  load(): void {
    const id = this.ctx.spaceId();
    this.api.listIngredients(id).subscribe({
      next: (items) => this.ingredients.set(items),
      error: (err) => this.toast.error(apiError(err)),
    });
    this.api.listDishes(id).subscribe({
      next: (dishes) => this.dishes.set(dishes),
      error: (err) => this.toast.error(apiError(err)),
    });
    this.api.listRecipes(id).subscribe({
      next: (recipes) => this.recipes.set(recipes),
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  visibleRecipes(): Recipe[] {
    const kw = this.keyword().trim().toLowerCase();
    if (!kw) return this.recipes();
    return this.recipes().filter(
      (recipe) =>
        recipe.title.toLowerCase().includes(kw) ||
        recipe.description?.toLowerCase().includes(kw) ||
        recipe.steps.toLowerCase().includes(kw) ||
        recipe.items.some((item) => item.itemName.toLowerCase().includes(kw)),
    );
  }

  itemName(id: string): string {
    return this.ingredients().find((item) => item.id === id)?.name ?? '未知食材';
  }

  boundDishes(recipeId: string): string {
    const names = this.dishes().filter((dish) => dish.recipeIds?.includes(recipeId)).map((dish) => dish.name);
    return names.length ? names.join('、') : '未绑定菜品';
  }

  clearError(field: string): void {
    this.fieldErrors.update((errors) => {
      if (!errors[field]) return errors;
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }

  openEditor(recipe?: Recipe): void {
    this.fieldErrors.set({});
    this.draft.set(
      recipe
        ? {
            id: recipe.id,
            title: recipe.title,
            description: recipe.description ?? '',
            rows: recipe.items.map((item) => ({ itemId: item.itemId, quantity: item.quantity, unit: item.unit })),
            steps: recipe.steps,
            minutes: recipe.minutes,
            servings: recipe.servings,
          }
        : { ...this.emptyDraft(), rows: [this.newRow()] },
    );
    this.showEditor.set(true);
  }

  addRow(): void {
    this.draft.update((draft) => ({ ...draft, rows: [...draft.rows, this.newRow()] }));
  }

  removeRow(index: number): void {
    this.draft.update((draft) => ({ ...draft, rows: draft.rows.filter((_, i) => i !== index) }));
  }

  onItemChange(index: number, itemId: string): void {
    const unit = this.ingredients().find((item) => item.id === itemId)?.defaultUnit ?? '份';
    this.draft.update((draft) => ({
      ...draft,
      rows: draft.rows.map((row, i) => (i === index ? { ...row, itemId, unit } : row)),
    }));
  }

  updateRow(index: number, field: 'quantity' | 'unit', value: string | number): void {
    this.draft.update((draft) => ({
      ...draft,
      rows: draft.rows.map((row, i) =>
        i === index
          ? { ...row, [field]: field === 'quantity' ? Number(value) || 0 : String(value) }
          : row,
      ),
    }));
  }

  save(): void {
    const draft = this.draft();
    const fields: Record<string, string | null> = {
      title: vRequired(draft.title, '菜谱标题', 40),
      description: vOptional(draft.description, '说明', 200),
      steps: vOptional(draft.steps, '做法步骤', 2000),
      minutes: vInt(draft.minutes, '耗时', 0, 10080, false),
      servings: vInt(draft.servings, '份量', 0, 99, false),
    };
    // 逐行校验食材明细
    draft.rows.forEach((row, i) => {
      fields[`row_${i}_item`] = vRequired(row.itemId, `第 ${i + 1} 行食材`);
      fields[`row_${i}_qty`] = vNumber(row.quantity, `第 ${i + 1} 行数量`, 0, 100000, true);
      fields[`row_${i}_unit`] = vRequired(row.unit, `第 ${i + 1} 行单位`, 20);
    });
    if (draft.rows.length === 0) fields['rows'] = '请至少添加一行食材';
    const errors = validate(fields);
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) return;
    const body: Partial<Recipe> = {
      title: draft.title.trim(),
      description: draft.description.trim(),
      items: draft.rows
        .filter((row) => !!row.itemId)
        .map((row) => ({
          id: '',
          recipeId: draft.id ?? '',
          itemId: row.itemId,
          itemName: this.itemName(row.itemId),
          quantity: Number(row.quantity) || 0,
          unit: row.unit.trim() || '份',
        })),
      steps: draft.steps,
      minutes: Number(draft.minutes) || 0,
      servings: Number(draft.servings) || 0,
    };
    const request$ = draft.id
      ? this.api.updateRecipe(draft.id, body)
      : this.api.createRecipe(this.ctx.spaceId(), body);
    request$.subscribe({
      next: () => {
        this.toast.success(draft.id ? '菜谱已更新' : '菜谱已添加');
        this.showEditor.set(false);
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  remove(recipe: Recipe): void {
    if (!window.confirm(`确定删除菜谱「${recipe.title}」吗？绑定菜品会自动解绑。`)) return;
    this.api.deleteRecipe(recipe.id).subscribe({
      next: () => {
        this.toast.success('菜谱已删除');
        this.load();
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  private newRow(): RecipeRow {
    const first = this.ingredients()[0];
    return { itemId: first?.id ?? '', quantity: 1, unit: first?.defaultUnit ?? '份' };
  }

  private emptyDraft(): RecipeDraft {
    return { title: '', description: '', rows: [], steps: '', minutes: 0, servings: 0 };
  }
}
