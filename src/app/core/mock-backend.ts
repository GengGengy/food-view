import { Injectable } from '@angular/core';
import { Observable, delay, of, throwError } from 'rxjs';
import {
  AdminUserPatch,
  AuthResponse,
  Category,
  CreateSpaceRequest,
  CreateVoteRequest,
  Dish,
  HistoryEntry,
  IngredientItem,
  IngredientKind,
  LoginRequest,
  PublicVote,
  Recipe,
  RecipeItem,
  RegisterRequest,
  Space,
  SpaceMember,
  User,
  Vote,
  VoteResult,
  VoteSource,
  VoteSubmitRequest,
} from './models';

type UserRecord = User & { password: string };
type SpaceRecord = Omit<Space, 'myRole' | 'canView' | 'canManage' | 'memberCount' | 'isAdminView'>;
type Session = { token: string; userId: string };

const K = {
  schema: 'fv_schema_version',
  users: 'fv_users',
  spaces: 'fv_spaces',
  members: 'fv_members',
  categories: 'fv_categories',
  ingredients: 'fv_ingredients',
  recipes: 'fv_recipes',
  dishes: 'fv_dishes',
  votes: 'fv_votes',
  history: 'fv_history',
  codes: 'fv_verify_codes',
  session: 'fv_mock_session',
  token: 'fv_token',
  storedUser: 'fv_user',
};

/**
 * 无后端时使用的本地模拟层：所有数据存 localStorage，接口语义与真实后端完全一致。
 * 后端就绪后把 environment.useMock 改成 false 即可，无需改任何页面代码。
 * 数据结构版本升级时会重置演示数据（只清理 fv_ 前缀的键）。
 */
@Injectable({ providedIn: 'root' })
export class MockBackend {
  constructor() {
    if (localStorage.getItem(K.schema) !== '5') {
      Object.values(K)
        .filter((key) => key !== K.schema)
        .forEach((key) => localStorage.removeItem(key));
      Object.keys(localStorage)
        .filter((key) => key.startsWith('fv_wheel_'))
        .forEach((key) => localStorage.removeItem(key));
      localStorage.setItem(K.schema, '5');
    }
    this.seed();
  }

  // ---------- 认证与账号 ----------
  sendCode(email: string): Observable<{ email: string; devCode?: string }> {
    const normalized = email.trim().toLowerCase();
    if (!normalized || !normalized.includes('@')) return this.fail('请先填写有效邮箱', 400);
    if (this.users().some((u) => u.email === normalized)) return this.fail('该邮箱已注册', 409);
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const codes = this.read<Record<string, { code: string; expiresAt: number }>>(K.codes, {});
    codes[normalized] = { code, expiresAt: Date.now() + 5 * 60 * 1000 };
    this.write(K.codes, codes);
    console.info(`[Mock] ${normalized} 的验证码是 ${code}（5 分钟内有效）`);
    return this.ok({ email: normalized, devCode: code });
  }

  register(req: RegisterRequest): Observable<AuthResponse> {
    const users = this.users();
    const email = req.email.trim().toLowerCase();
    if (users.some((u) => u.email === email)) return this.fail('该邮箱已注册', 409);
    const codes = this.read<Record<string, { code: string; expiresAt: number }>>(K.codes, {});
    const stored = codes[email];
    if (!stored || stored.expiresAt < Date.now()) return this.fail('验证码已过期，请重新发送', 400);
    if (stored.code !== req.code.trim()) return this.fail('验证码不正确', 400);
    const user: UserRecord = {
      id: this.uid('u'),
      email,
      displayName: req.displayName.trim() || email.split('@')[0],
      password: req.password,
      createdAt: this.now(),
      isAdmin: false,
    };
    users.push(user);
    this.write(K.users, users);
    delete codes[email];
    this.write(K.codes, codes);
    return this.ok(this.signIn(user));
  }

  login(req: LoginRequest): Observable<AuthResponse> {
    const email = req.email.trim().toLowerCase();
    const user = this.users().find((u) => u.email === email && u.password === req.password);
    if (!user) return this.fail('邮箱或密码不正确', 401);
    return this.ok(this.signIn(user));
  }

  me(userId: string): Observable<User> {
    const user = this.users().find((u) => u.id === userId);
    if (!user) return this.fail('登录已失效，请重新登录', 401);
    return this.ok(this.publicUser(user));
  }

  updateProfile(userId: string, patch: { displayName?: string; password?: string }): Observable<User> {
    const users = this.users();
    const user = users.find((u) => u.id === userId);
    if (!user) return this.fail('登录已失效，请重新登录', 401);
    if (patch.displayName !== undefined) user.displayName = patch.displayName.trim() || user.displayName;
    if (patch.password !== undefined) {
      if (patch.password.length < 6) return this.fail('密码至少 6 位', 400);
      user.password = patch.password;
    }
    this.write(K.users, users);
    return this.ok(this.publicUser(user));
  }

  listUsers(adminId: string): Observable<User[]> {
    if (!this.isAdmin(adminId)) return this.fail('需要系统管理员权限', 403);
    return this.ok(this.users().map((u) => this.publicUser(u)));
  }

  createUser(
    adminId: string,
    body: { email: string; password: string; displayName: string; isAdmin: boolean },
  ): Observable<User> {
    if (!this.isAdmin(adminId)) return this.fail('需要系统管理员权限', 403);
    const users = this.users();
    const email = body.email.trim().toLowerCase();
    if (!email || body.password.length < 6) return this.fail('请填写邮箱和至少 6 位密码', 400);
    if (users.some((u) => u.email === email)) return this.fail('该邮箱已存在', 409);
    const user: UserRecord = {
      id: this.uid('u'),
      email,
      displayName: body.displayName.trim() || email.split('@')[0],
      password: body.password,
      createdAt: this.now(),
      isAdmin: !!body.isAdmin,
    };
    users.push(user);
    this.write(K.users, users);
    return this.ok(this.publicUser(user));
  }

  updateUser(adminId: string, userId: string, patch: AdminUserPatch): Observable<User> {
    if (!this.isAdmin(adminId)) return this.fail('需要系统管理员权限', 403);
    const users = this.users();
    const user = users.find((u) => u.id === userId);
    if (!user) return this.fail('账号不存在', 404);
    if (patch.email !== undefined) {
      const email = patch.email.trim().toLowerCase();
      if (!email) return this.fail('邮箱不能为空', 400);
      if (users.some((u) => u.email === email && u.id !== userId)) return this.fail('该邮箱已被使用', 409);
      user.email = email;
    }
    if (patch.displayName !== undefined) user.displayName = patch.displayName.trim() || user.displayName;
    if (patch.password !== undefined) {
      if (patch.password.length < 6) return this.fail('密码至少 6 位', 400);
      user.password = patch.password;
    }
    if (patch.isAdmin !== undefined) {
      if (userId === adminId && !patch.isAdmin) return this.fail('不能取消自己的管理员身份', 400);
      user.isAdmin = patch.isAdmin;
    }
    this.write(K.users, users);
    return this.ok(this.publicUser(user));
  }

  deleteUser(adminId: string, userId: string): Observable<void> {
    if (!this.isAdmin(adminId)) return this.fail('需要系统管理员权限', 403);
    if (userId === adminId) return this.fail('不能删除自己的账号', 400);
    const users = this.users();
    const user = users.find((u) => u.id === userId);
    if (!user) return this.fail('账号不存在', 404);
    this.write(K.users, users.filter((u) => u.id !== userId));
    this.write(K.members, this.members().filter((m) => m.userId !== userId));
    // 清理该账号的投票结果与参与资格，避免孤儿引用
    const votes = this.votes().map((v) => ({
      ...v,
      memberIds: (v.memberIds ?? []).filter((id) => id !== userId),
      results: v.results.filter((r) => r.userId !== userId),
    }));
    this.write(K.votes, votes);
    votes.forEach((v) => this.syncVoteWinners(v));
    return this.ok(undefined);
  }

  // ---------- 空间 ----------
  listSpaces(userId: string): Observable<Space[]> {
    const spaces = this.spaces()
      .filter((s) => this.canRead(s.id, userId))
      .map((s) => this.toSpace(s, userId));
    return this.ok(spaces);
  }

  createSpace(userId: string, body: CreateSpaceRequest): Observable<Space> {
    const sourceId = body.copyFromSpaceId;
    if (sourceId) {
      const source = this.spaces().find((s) => s.id === sourceId);
      if (!source || !this.canRead(sourceId, userId)) return this.fail('源空间不存在或无访问权限', 403);
    }
    const space: SpaceRecord = {
      id: this.uid('s'),
      name: body.name.trim(),
      description: body.description.trim(),
      ownerId: userId,
      createdAt: this.now(),
    };
    const spaces = this.spaces();
    spaces.push(space);
    this.write(K.spaces, spaces);

    const members = this.members();
    members.push(this.memberRecord(space.id, userId, true, true, 'OWNER'));

    if (sourceId) {
      // 复制分类、食材库、菜谱、菜品和成员；投票与历史不复制
      const categories = this.categories().filter((c) => c.spaceId === sourceId);
      const categoryMap = new Map<string, string>();
      categories.forEach((c) => {
        const id = this.uid('c');
        categoryMap.set(c.id, id);
        this.write(K.categories, [...this.categories(), { ...c, id, spaceId: space.id }]);
      });

      const ingredients = this.ingredients().filter((i) => i.spaceId === sourceId);
      const ingredientMap = new Map<string, string>();
      ingredients.forEach((i) => {
        const id = this.uid('i');
        ingredientMap.set(i.id, id);
        this.write(K.ingredients, [...this.ingredients(), { ...i, id, spaceId: space.id, createdBy: userId, createdAt: this.now() }]);
      });

      const recipes = this.recipes().filter((r) => r.spaceId === sourceId);
      const recipeMap = new Map<string, string>();
      recipes.forEach((r) => {
        const id = this.uid('r');
        recipeMap.set(r.id, id);
        const copied: Recipe = {
          ...r,
          id,
          spaceId: space.id,
          createdBy: userId,
          createdAt: this.now(),
          items: r.items.map((item) => ({
            ...item,
            id: this.uid('ri'),
            recipeId: id,
            itemId: ingredientMap.get(item.itemId) ?? item.itemId,
          })),
        };
        this.write(K.recipes, [...this.recipes(), copied]);
      });

      this.dishes()
        .filter((d) => d.spaceId === sourceId)
        .forEach((d) => {
          this.write(K.dishes, [
            ...this.dishes(),
            {
              ...d,
              id: this.uid('d'),
              spaceId: space.id,
              categoryId: categoryMap.get(d.categoryId) ?? '',
              recipeIds: d.recipeIds.map((rid) => recipeMap.get(rid) ?? rid).filter(Boolean),
              createdBy: userId,
              createdAt: this.now(),
            },
          ]);
        });

      this.members()
        .filter((m) => m.spaceId === sourceId && m.role !== 'OWNER' && m.userId !== userId)
        .forEach((m) => {
          members.push({
            ...m,
            id: this.uid('m'),
            spaceId: space.id,
            role: 'MEMBER',
            createdAt: this.now(),
          });
        });
    }

    this.write(K.members, members);
    return this.ok(this.toSpace(space, userId));
  }

  getSpace(spaceId: string, userId: string): Observable<Space> {
    const space = this.spaces().find((s) => s.id === spaceId);
    if (!space || !this.canRead(spaceId, userId)) return this.fail('空间不存在或无访问权限', 403);
    return this.ok(this.toSpace(space, userId));
  }

  deleteSpace(spaceId: string, userId: string): Observable<void> {
    const space = this.spaces().find((s) => s.id === spaceId);
    if (!space) return this.fail('空间不存在', 404);
    if (!this.isAdmin(userId) && space.ownerId !== userId) return this.fail('只有创建者或管理员可以删除空间', 403);
    this.write(K.spaces, this.spaces().filter((s) => s.id !== spaceId));
    this.write(K.members, this.members().filter((m) => m.spaceId !== spaceId));
    this.write(K.categories, this.categories().filter((c) => c.spaceId !== spaceId));
    this.write(K.ingredients, this.ingredients().filter((i) => i.spaceId !== spaceId));
    this.write(K.recipes, this.recipes().filter((r) => r.spaceId !== spaceId));
    this.write(K.dishes, this.dishes().filter((d) => d.spaceId !== spaceId));
    this.write(K.votes, this.votes().filter((v) => v.spaceId !== spaceId));
    this.write(K.history, this.history().filter((h) => h.spaceId !== spaceId));
    return this.ok(undefined);
  }

  listMembers(spaceId: string, userId: string): Observable<SpaceMember[]> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    return this.ok(this.members().filter((m) => m.spaceId === spaceId));
  }

  addMember(
    spaceId: string,
    userId: string,
    email: string,
    canView: boolean,
    canManage: boolean,
    note: string,
  ): Observable<SpaceMember> {
    if (!this.canManage(spaceId, userId)) return this.fail('需要空间配置权限', 403);
    const target = this.users().find((u) => u.email === email.trim().toLowerCase());
    if (!target) return this.fail('该邮箱尚未注册，请先让用户注册', 404);
    if (target.id === userId) return this.fail('不能添加自己为共享成员', 400);
    const members = this.members();
    const existing = members.find((m) => m.spaceId === spaceId && m.userId === target.id);
    if (existing) {
      existing.canView = canView || canManage;
      existing.canManage = canManage;
      existing.note = note.trim();
      this.write(K.members, members);
      return this.ok(existing);
    }
    const member = this.memberRecord(spaceId, target.id, canView || canManage, canManage, 'MEMBER');
    member.note = note.trim();
    members.push(member);
    this.write(K.members, members);
    return this.ok(member);
  }

  updateMember(
    spaceId: string,
    memberId: string,
    userId: string,
    canView: boolean,
    canManage: boolean,
    note: string,
  ): Observable<SpaceMember> {
    const space = this.spaces().find((s) => s.id === spaceId);
    if (!space) return this.fail('空间不存在', 404);
    if (!this.isAdmin(userId) && space.ownerId !== userId) return this.fail('只有创建者或管理员可以调整成员权限', 403);
    const members = this.members();
    const member = members.find((m) => m.id === memberId && m.spaceId === spaceId);
    if (!member) return this.fail('成员不存在', 404);
    if (member.role === 'OWNER' && (canView !== member.canView || canManage !== member.canManage)) {
      return this.fail('创建者权限不可修改', 403);
    }
    member.canView = canView || canManage;
    member.canManage = canManage;
    if (note !== undefined) member.note = note.trim();
    this.write(K.members, members);
    return this.ok(member);
  }

  removeMember(spaceId: string, memberId: string, userId: string): Observable<void> {
    const space = this.spaces().find((s) => s.id === spaceId);
    if (!space) return this.fail('空间不存在', 404);
    if (!this.isAdmin(userId) && space.ownerId !== userId) return this.fail('只有创建者或管理员可以移除成员', 403);
    this.write(K.members, this.members().filter((m) => m.id !== memberId || m.spaceId !== spaceId));
    return this.ok(undefined);
  }

  // ---------- 分类 ----------
  listCategories(spaceId: string, userId: string): Observable<Category[]> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    return this.ok(this.categories().filter((c) => c.spaceId === spaceId).sort((a, b) => a.sortOrder - b.sortOrder));
  }

  createCategory(spaceId: string, userId: string, name: string): Observable<Category> {
    if (!this.canManage(spaceId, userId)) return this.fail('需要空间配置权限', 403);
    const list = this.categories();
    const category: Category = {
      id: this.uid('c'),
      spaceId,
      name: name.trim(),
      sortOrder: list.filter((c) => c.spaceId === spaceId).length,
    };
    list.push(category);
    this.write(K.categories, list);
    return this.ok(category);
  }

  renameCategory(id: string, userId: string, name: string): Observable<Category> {
    const list = this.categories();
    const category = list.find((c) => c.id === id);
    if (!category || !this.canManage(category.spaceId, userId)) return this.fail('无操作权限', 403);
    category.name = name.trim();
    this.write(K.categories, list);
    return this.ok(category);
  }

  deleteCategory(id: string, userId: string): Observable<void> {
    const category = this.categories().find((c) => c.id === id);
    if (!category || !this.canManage(category.spaceId, userId)) return this.fail('无操作权限', 403);
    const dishIds = this.dishes().filter((d) => d.categoryId === id).map((d) => d.id);
    this.write(K.categories, this.categories().filter((c) => c.id !== id));
    this.write(K.dishes, this.dishes().filter((d) => d.categoryId !== id));
    this.pruneDeletedDishes(dishIds);
    return this.ok(undefined);
  }

  // ---------- 基础食品与调料 ----------
  listIngredients(spaceId: string, userId: string): Observable<IngredientItem[]> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    return this.ok(this.ingredients().filter((i) => i.spaceId === spaceId));
  }

  createIngredient(
    spaceId: string,
    userId: string,
    name: string,
    kind: IngredientKind,
    defaultUnit: string,
  ): Observable<IngredientItem> {
    if (!this.canManage(spaceId, userId)) return this.fail('需要空间配置权限', 403);
    if (!name.trim()) return this.fail('请输入名称', 400);
    const item: IngredientItem = {
      id: this.uid('i'),
      spaceId,
      name: name.trim(),
      kind,
      defaultUnit: defaultUnit.trim() || '份',
      createdBy: userId,
      createdAt: this.now(),
    };
    const list = this.ingredients();
    list.push(item);
    this.write(K.ingredients, list);
    return this.ok(item);
  }

  updateIngredient(id: string, userId: string, patch: Partial<IngredientItem>): Observable<IngredientItem> {
    const list = this.ingredients();
    const item = list.find((i) => i.id === id);
    if (!item || !this.canManage(item.spaceId, userId)) return this.fail('无操作权限', 403);
    Object.assign(item, patch);
    this.write(K.ingredients, list);
    this.write(
      K.recipes,
      this.recipes().map((recipe) => ({
        ...recipe,
        items: recipe.items.map((ri) => (ri.itemId === id ? { ...ri, itemName: item.name } : ri)),
      })),
    );
    return this.ok(item);
  }

  deleteIngredient(id: string, userId: string): Observable<void> {
    const item = this.ingredients().find((i) => i.id === id);
    if (!item || !this.canManage(item.spaceId, userId)) return this.fail('无操作权限', 403);
    this.write(K.ingredients, this.ingredients().filter((i) => i.id !== id));
    this.write(
      K.recipes,
      this.recipes().map((recipe) => ({ ...recipe, items: recipe.items.filter((ri) => ri.itemId !== id) })),
    );
    return this.ok(undefined);
  }

  // ---------- 菜品 ----------
  listDishes(spaceId: string, userId: string): Observable<Dish[]> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    return this.ok(this.dishes().filter((d) => d.spaceId === spaceId));
  }

  createDish(spaceId: string, userId: string, body: Partial<Dish>): Observable<Dish> {
    if (!this.canManage(spaceId, userId)) return this.fail('需要空间配置权限', 403);
    if (!body.categoryId || !this.categories().some((c) => c.id === body.categoryId && c.spaceId === spaceId)) {
      return this.fail('请选择有效的菜品分类', 400);
    }
    const recipeIds = body.recipeIds ?? [];
    if (recipeIds.some((id) => !this.recipes().some((r) => r.id === id && r.spaceId === spaceId))) {
      return this.fail('所选菜谱不存在', 400);
    }
    const dish: Dish = {
      id: this.uid('d'),
      spaceId,
      categoryId: body.categoryId,
      name: body.name?.trim() ?? '',
      description: body.description ?? '',
      imageUrl: body.imageUrl ?? '',
      tags: body.tags ?? [],
      recipeIds,
      createdBy: userId,
      createdAt: this.now(),
    };
    const list = this.dishes();
    list.push(dish);
    this.write(K.dishes, list);
    return this.ok(dish);
  }

  updateDish(id: string, userId: string, body: Partial<Dish>): Observable<Dish> {
    const list = this.dishes();
    const dish = list.find((d) => d.id === id);
    if (!dish || !this.canManage(dish.spaceId, userId)) return this.fail('无操作权限', 403);
    if (body.categoryId && !this.categories().some((c) => c.id === body.categoryId && c.spaceId === dish.spaceId)) {
      return this.fail('请选择有效的菜品分类', 400);
    }
    if (body.recipeIds?.some((rid) => !this.recipes().some((r) => r.id === rid && r.spaceId === dish.spaceId))) {
      return this.fail('所选菜谱不存在', 400);
    }
    Object.assign(dish, body);
    this.write(K.dishes, list);
    return this.ok(dish);
  }

  deleteDish(id: string, userId: string): Observable<void> {
    const dish = this.dishes().find((d) => d.id === id);
    if (!dish || !this.canManage(dish.spaceId, userId)) return this.fail('无操作权限', 403);
    this.write(K.dishes, this.dishes().filter((d) => d.id !== id));
    this.pruneDeletedDishes([id]);
    return this.ok(undefined);
  }

  // ---------- 菜谱 ----------
  listRecipes(spaceId: string, userId: string): Observable<Recipe[]> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    return this.ok(this.recipes().filter((r) => r.spaceId === spaceId));
  }

  createRecipe(spaceId: string, userId: string, body: Partial<Recipe>): Observable<Recipe> {
    if (!this.canManage(spaceId, userId)) return this.fail('需要空间配置权限', 403);
    const recipe: Recipe = {
      id: this.uid('r'),
      spaceId,
      title: body.title?.trim() || '未命名菜谱',
      description: body.description ?? '',
      items: (body.items ?? []).map((item) => ({ ...item, id: item.id || this.uid('ri') })),
      steps: body.steps ?? '',
      minutes: body.minutes ?? 0,
      servings: body.servings ?? 0,
      createdBy: userId,
      createdAt: this.now(),
    };
    const list = this.recipes();
    list.push(recipe);
    this.write(K.recipes, list);
    return this.ok(recipe);
  }

  updateRecipe(id: string, userId: string, body: Partial<Recipe>): Observable<Recipe> {
    const list = this.recipes();
    const recipe = list.find((r) => r.id === id);
    if (!recipe || !this.canManage(recipe.spaceId, userId)) return this.fail('无操作权限', 403);
    Object.assign(recipe, body);
    recipe.items = recipe.items.map((item) => ({ ...item, id: item.id || this.uid('ri') }));
    this.write(K.recipes, list);
    return this.ok(recipe);
  }

  deleteRecipe(id: string, userId: string): Observable<void> {
    const recipe = this.recipes().find((r) => r.id === id);
    if (!recipe || !this.canManage(recipe.spaceId, userId)) return this.fail('无操作权限', 403);
    this.write(K.recipes, this.recipes().filter((r) => r.id !== id));
    this.write(
      K.dishes,
      this.dishes().map((d) => ({ ...d, recipeIds: d.recipeIds.filter((rid) => rid !== id) })),
    );
    return this.ok(undefined);
  }

  // ---------- 投票 ----------
  createVote(spaceId: string, userId: string, body: CreateVoteRequest): Observable<Vote> {
    if (!this.canManage(spaceId, userId)) return this.fail('需要空间配置权限', 403);
    if (!body.dishIds.length) return this.fail('请至少选择一道候选菜', 400);
    if (!body.deadline || new Date(body.deadline).getTime() <= Date.now()) {
      return this.fail('请选择有效的结束时间（需晚于当前时间）', 400);
    }
    const allowedIds = new Set(
      this.members().filter((m) => m.spaceId === spaceId && m.canView).map((m) => m.userId),
    );
    const memberIds = body.memberIds ?? [];
    if (memberIds.some((id) => !allowedIds.has(id))) {
      return this.fail('参与成员必须是空间内可浏览的成员', 400);
    }
    const topN = Math.min(Math.max(1, body.topN || 1), body.dishIds.length);
    const vote: Vote = {
      id: this.uid('v'),
      spaceId,
      title: body.title.trim() || '今日投票',
      note: (body.note ?? '').trim(),
      voteDate: body.voteDate,
      deadline: new Date(body.deadline).toISOString(),
      createdBy: userId,
      createdAt: this.now(),
      status: 'OPEN',
      categoryIds: body.categoryIds ?? [],
      dishIds: body.dishIds,
      memberIds,
      topN,
      winners: [],
      inviteToken: this.uid('t'),
      results: [],
    };
    const list = this.votes();
    list.push(vote);
    this.write(K.votes, list);
    return this.ok(vote);
  }

  listVotes(spaceId: string, userId: string): Observable<Vote[]> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    return this.ok(
      this.votes()
        .filter((v) => v.spaceId === spaceId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  }

  activeVote(spaceId: string, userId: string): Observable<Vote | null> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    const vote = this.votes()
      .filter((v) => v.spaceId === spaceId && v.status === 'OPEN')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return this.ok(vote ?? null);
  }

  getVotePublic(token: string, userId?: string): Observable<PublicVote> {
    const vote = this.votes().find((v) => v.inviteToken === token);
    if (!vote) return this.fail('链接无效或已过期', 404);
    const participants = new Set(vote.memberIds ?? []);
    const members = this.members()
      .filter((m) => m.spaceId === vote.spaceId && m.canView && (!participants.size || participants.has(m.userId)))
      .map((m) => ({ id: m.userId, email: m.email, displayName: m.displayName }));
    return this.ok({
      id: vote.id,
      title: vote.title,
      note: vote.note ?? '',
      voteDate: vote.voteDate,
      deadline: vote.deadline,
      status: vote.status,
      options: vote.dishIds.map((id) => {
        const dish = this.dishes().find((d) => d.id === id);
        return {
          id,
          name: dish?.name ?? '已删除的菜品',
          recipes: (dish?.recipeIds ?? [])
            .map((rid) => this.recipes().find((r) => r.id === rid))
            .filter((r): r is Recipe => !!r)
            .map((r) => ({ id: r.id, title: r.title, description: r.description })),
        };
      }),
      members,
      resultCount: vote.results.length,
      myChoice: userId ? vote.results.find((r) => r.userId === userId) : undefined,
    });
  }

  submitVoteResult(voteId: string, userId: string, body: VoteSubmitRequest): Observable<Vote> {
    const votes = this.votes();
    const vote = votes.find((v) => v.id === voteId);
    if (!vote) return this.fail('投票不存在', 404);
    if (vote.status !== 'OPEN') return this.fail('投票已结束', 409);
    if (vote.deadline && new Date(vote.deadline).getTime() <= Date.now()) return this.fail('投票已截止', 409);
    if ((vote.memberIds?.length ?? 0) > 0 && !vote.memberIds.includes(userId)) {
      return this.fail('你不在此次投票的参与名单中', 403);
    }
    const dish = this.dishes().find((d) => d.id === body.dishId);
    if (!dish || !vote.dishIds.includes(body.dishId)) return this.fail('菜品不在本次投票范围内', 400);
    const recipe = body.recipeId ? this.recipes().find((r) => r.id === body.recipeId) : undefined;
    if (body.recipeId && (!recipe || !dish.recipeIds.includes(body.recipeId))) {
      return this.fail('所选菜谱不属于该菜品', 400);
    }
    const user = this.users().find((u) => u.id === userId);
    this.recordResult(vote, userId, user?.email ?? userId, dish, body.source, body.recipeId ?? '', recipe?.title ?? '', body.note ?? '');
    this.syncVoteWinners(vote);
    this.write(K.votes, votes);
    return this.ok(vote);
  }

  submitPublicVoteResult(token: string, body: VoteSubmitRequest): Observable<PublicVote> {
    const votes = this.votes();
    const vote = votes.find((v) => v.inviteToken === token);
    if (!vote) return this.fail('链接无效或已过期', 404);
    if (vote.status !== 'OPEN') return this.fail('投票已结束', 409);
    if (vote.deadline && new Date(vote.deadline).getTime() <= Date.now()) return this.fail('投票已截止', 409);
    if (!body.userId) return this.fail('请选择你的身份，不能匿名投票', 400);
    if ((vote.memberIds?.length ?? 0) > 0 && !vote.memberIds.includes(body.userId)) {
      return this.fail('你不在此次投票的参与名单中', 403);
    }
    const user = this.users().find((u) => u.id === body.userId);
    const allowed = this.members().some(
      (m) => m.spaceId === vote.spaceId && m.userId === body.userId && m.canView,
    );
    if (!user || !allowed) return this.fail('身份无效或不是该空间的成员', 403);
    const dish = this.dishes().find((d) => d.id === body.dishId);
    if (!dish || !vote.dishIds.includes(body.dishId)) return this.fail('菜品不在本次投票范围内', 400);
    const recipe = body.recipeId ? this.recipes().find((r) => r.id === body.recipeId) : undefined;
    if (body.recipeId && (!recipe || !dish.recipeIds.includes(body.recipeId))) {
      return this.fail('所选菜谱不属于该菜品', 400);
    }
    this.recordResult(vote, user.id, user.email, dish, body.source, body.recipeId ?? '', recipe?.title ?? '', body.note ?? '');
    this.syncVoteWinners(vote);
    this.write(K.votes, votes);
    console.info('[Mock] 实名结果已记录，真实后端应在此给发起人发送带链接的邮件');
    return this.getVotePublic(token, user.id);
  }

  closeVote(voteId: string, userId: string): Observable<Vote> {
    const votes = this.votes();
    const vote = votes.find((v) => v.id === voteId);
    if (!vote) return this.fail('投票不存在', 404);
    if (!this.canManage(vote.spaceId, userId)) return this.fail('需要空间配置权限', 403);
    vote.status = 'CLOSED';
    this.syncVoteWinners(vote);
    this.write(K.votes, votes);
    return this.ok(vote);
  }

  // ---------- 历史记录 ----------
  listHistory(spaceId: string, userId: string): Observable<HistoryEntry[]> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    return this.ok(
      this.history()
        .filter((h) => h.spaceId === spaceId)
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
    );
  }

  recordWheelPick(spaceId: string, userId: string, dishId: string): Observable<HistoryEntry> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    const dish = this.dishes().find((d) => d.id === dishId && d.spaceId === spaceId);
    if (!dish) return this.fail('菜品不存在', 404);
    const entry: HistoryEntry = {
      id: this.uid('h'),
      spaceId,
      date: this.today(),
      source: 'WHEEL',
      dishId: dish.id,
      dishName: dish.name,
      createdAt: this.now(),
    };
    const list = this.history();
    list.push(entry);
    this.write(K.history, list);
    return this.ok(entry);
  }

  // ---------- 内部工具 ----------
  private recordResult(
    vote: Vote,
    userId: string,
    email: string,
    dish: Dish,
    source: VoteSource,
    recipeId: string,
    recipeName: string,
    note: string,
  ) {
    const result: VoteResult = {
      id: this.uid('vr'),
      voteId: vote.id,
      userId,
      email,
      dishId: dish.id,
      dishName: dish.name,
      source,
      recipeId,
      recipeName,
      note,
      createdAt: this.now(),
    };
    vote.results = [...vote.results.filter((r) => r.userId !== userId), result];
  }

  /** 删除菜品/分类后清理投票候选、结果与历史中的孤儿引用 */
  private pruneDeletedDishes(ids: string[]): void {
    if (!ids.length) return;
    const gone = new Set(ids);
    const votes = this.votes().map((v) => ({
      ...v,
      dishIds: v.dishIds.filter((id) => !gone.has(id)),
      results: v.results.filter((r) => !gone.has(r.dishId)),
    }));
    this.write(K.votes, votes);
    votes.forEach((v) => this.syncVoteWinners(v));
    this.write(K.history, this.history().filter((h) => !gone.has(h.dishId)));
  }

  /** 得票最高的前 topN 道菜为今日菜品，并同步到历史记录 */
  private syncVoteWinners(vote: Vote): void {
    const counts = new Map<string, number>();
    for (const result of vote.results) counts.set(result.dishId, (counts.get(result.dishId) ?? 0) + 1);
    const winners = [...vote.dishIds].sort(
      (a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || vote.dishIds.indexOf(a) - vote.dishIds.indexOf(b),
    ).slice(0, vote.topN);
    vote.winners = winners;

    const history = this.history().filter((h) => !(h.source === 'VOTE' && h.voteId === vote.id));
    for (const dishId of winners) {
      const dish = this.dishes().find((d) => d.id === dishId);
      history.push({
        id: this.uid('h'),
        spaceId: vote.spaceId,
        date: vote.voteDate,
        source: 'VOTE',
        dishId,
        dishName: dish?.name ?? '已删除的菜品',
        voteId: vote.id,
        createdAt: this.now(),
      });
    }
    this.write(K.history, history);
  }

  private signIn(user: UserRecord): AuthResponse {
    const payload = { sub: user.id, email: user.email, exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7 };
    const b64 = (input: string) =>
      btoa(input).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const token = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(JSON.stringify(payload))}.mock`;
    this.write(K.session, { token, userId: user.id } satisfies Session);
    return { token, user: this.publicUser(user) };
  }

  private publicUser(user: UserRecord): User {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      createdAt: user.createdAt,
      isAdmin: user.isAdmin,
    };
  }

  private memberRecord(
    spaceId: string,
    userId: string,
    canView: boolean,
    canManage: boolean,
    role: 'OWNER' | 'MEMBER',
  ): SpaceMember {
    const user = this.users().find((u) => u.id === userId);
    return {
      id: this.uid('m'),
      spaceId,
      userId,
      email: user?.email ?? '',
      displayName: user?.displayName ?? '',
      role,
      canView,
      canManage,
      note: '',
      createdAt: this.now(),
    };
  }

  private toSpace(space: SpaceRecord, userId: string): Space {
    const members = this.members().filter((m) => m.spaceId === space.id);
    const mine = members.find((m) => m.userId === userId);
    const owner = space.ownerId === userId;
    const admin = this.isAdmin(userId);
    return {
      ...space,
      myRole: owner ? 'OWNER' : 'MEMBER',
      canView: admin || owner || !!mine?.canView,
      canManage: admin || owner || !!mine?.canManage,
      isAdminView: admin,
      memberCount: members.length,
    };
  }

  private isAdmin(userId: string): boolean {
    return !!this.users().find((u) => u.id === userId)?.isAdmin;
  }

  private canRead(spaceId: string, userId: string): boolean {
    const space = this.spaces().find((s) => s.id === spaceId);
    if (!space) return false;
    if (this.isAdmin(userId) || space.ownerId === userId) return true;
    return this.members().some((m) => m.spaceId === spaceId && m.userId === userId && m.canView);
  }

  private canManage(spaceId: string, userId: string): boolean {
    const space = this.spaces().find((s) => s.id === spaceId);
    if (!space) return false;
    if (this.isAdmin(userId) || space.ownerId === userId) return true;
    return this.members().some((m) => m.spaceId === spaceId && m.userId === userId && m.canManage);
  }

  private ok<T>(value: T): Observable<T> {
    return of(this.clone(value)).pipe(delay(80));
  }

  private fail(message: string, status = 400): Observable<never> {
    return throwError(() => ({ status, error: { message } }));
  }

  private clone<T>(value: T): T {
    return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
  }

  private now(): string {
    return new Date().toISOString();
  }

  private today(): string {
    return this.now().slice(0, 10);
  }

  private yesterday(): string {
    const date = new Date();
    date.setDate(date.getDate() - 1);
    return date.toISOString().slice(0, 10);
  }

  private uid(prefix: string): string {
    return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;
  }

  private users(): UserRecord[] {
    return this.read<UserRecord[]>(K.users, []);
  }
  private spaces(): SpaceRecord[] {
    return this.read<SpaceRecord[]>(K.spaces, []);
  }
  private members(): SpaceMember[] {
    return this.read<SpaceMember[]>(K.members, []);
  }
  private categories(): Category[] {
    return this.read<Category[]>(K.categories, []);
  }
  private ingredients(): IngredientItem[] {
    return this.read<IngredientItem[]>(K.ingredients, []);
  }
  private recipes(): Recipe[] {
    return this.read<Recipe[]>(K.recipes, []);
  }
  private dishes(): Dish[] {
    return this.read<Dish[]>(K.dishes, []);
  }
  private votes(): Vote[] {
    return this.read<Vote[]>(K.votes, []);
  }
  private history(): HistoryEntry[] {
    return this.read<HistoryEntry[]>(K.history, []);
  }
  private read<T>(key: string, fallback: T): T {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  private write(key: string, value: unknown): void {
    localStorage.setItem(key, JSON.stringify(value));
  }

  private seed(): void {
    if (this.users().length) return;
    const timestamp = this.now();
    const admin: UserRecord = {
      id: 'u_admin',
      email: 'admin@food.dev',
      displayName: '系统管理员',
      password: '123456',
      createdAt: timestamp,
      isAdmin: true,
    };
    const user: UserRecord = {
      id: 'u_demo',
      email: 'demo@food.dev',
      displayName: '美食家',
      password: '123456',
      createdAt: timestamp,
      isAdmin: false,
    };
    const space: SpaceRecord = {
      id: 's_demo',
      name: '今天吃什么',
      description: '一个用来决定今天吃什么的共享空间',
      ownerId: user.id,
      createdAt: timestamp,
    };
    const categories: Category[] = [
      { id: 'c_cn', spaceId: space.id, name: '中餐', sortOrder: 0 },
      { id: 'c_jp', spaceId: space.id, name: '日料', sortOrder: 1 },
      { id: 'c_light', spaceId: space.id, name: '轻食', sortOrder: 2 },
    ];
    const ingredients: IngredientItem[] = [
      { id: 'i_tomato', spaceId: space.id, name: '番茄', kind: 'FOOD', defaultUnit: '个', createdBy: user.id, createdAt: timestamp },
      { id: 'i_egg', spaceId: space.id, name: '鸡蛋', kind: 'FOOD', defaultUnit: '个', createdBy: user.id, createdAt: timestamp },
      { id: 'i_potato', spaceId: space.id, name: '土豆', kind: 'FOOD', defaultUnit: '个', createdBy: user.id, createdAt: timestamp },
      { id: 'i_carrot', spaceId: space.id, name: '胡萝卜', kind: 'FOOD', defaultUnit: '根', createdBy: user.id, createdAt: timestamp },
      { id: 'i_rice', spaceId: space.id, name: '米饭', kind: 'FOOD', defaultUnit: '碗', createdBy: user.id, createdAt: timestamp },
      { id: 'i_chicken', spaceId: space.id, name: '鸡胸肉', kind: 'FOOD', defaultUnit: '克', createdBy: user.id, createdAt: timestamp },
      { id: 'i_beef', spaceId: space.id, name: '牛肉', kind: 'FOOD', defaultUnit: '克', createdBy: user.id, createdAt: timestamp },
      { id: 'i_quinoa', spaceId: space.id, name: '藜麦', kind: 'FOOD', defaultUnit: '克', createdBy: user.id, createdAt: timestamp },
      { id: 'i_salt', spaceId: space.id, name: '盐', kind: 'SEASONING', defaultUnit: '茶匙', createdBy: user.id, createdAt: timestamp },
      { id: 'i_sugar', spaceId: space.id, name: '糖', kind: 'SEASONING', defaultUnit: '茶匙', createdBy: user.id, createdAt: timestamp },
      { id: 'i_soy', spaceId: space.id, name: '生抽', kind: 'SEASONING', defaultUnit: '勺', createdBy: user.id, createdAt: timestamp },
      { id: 'i_curry', spaceId: space.id, name: '咖喱块', kind: 'SEASONING', defaultUnit: '块', createdBy: user.id, createdAt: timestamp },
      { id: 'i_oil', spaceId: space.id, name: '食用油', kind: 'SEASONING', defaultUnit: '勺', createdBy: user.id, createdAt: timestamp },
    ];
    const recipeItem = (recipeId: string, itemId: string, itemName: string, quantity: number, unit: string): RecipeItem => ({
      id: this.uid('ri'),
      recipeId,
      itemId,
      itemName,
      quantity,
      unit,
    });
    const recipes: Recipe[] = [
      {
        id: 'r1', spaceId: space.id, title: '番茄炒蛋',
        description: '清淡微甜，适合夏天和下饭',
        items: [
          recipeItem('r1', 'i_tomato', '番茄', 2, '个'),
          recipeItem('r1', 'i_egg', '鸡蛋', 3, '个'),
          recipeItem('r1', 'i_salt', '盐', 1, '茶匙'),
          recipeItem('r1', 'i_sugar', '糖', 1, '茶匙'),
        ],
        steps: '1. 鸡蛋打散炒熟盛出\n2. 番茄炒出汁\n3. 倒回鸡蛋翻炒调味',
        minutes: 15, servings: 2, createdBy: user.id, createdAt: timestamp,
      },
      {
        id: 'r2', spaceId: space.id, title: '日式咖喱饭',
        description: '浓郁微辣，暖胃饱腹',
        items: [
          recipeItem('r2', 'i_curry', '咖喱块', 2, '块'),
          recipeItem('r2', 'i_potato', '土豆', 1, '个'),
          recipeItem('r2', 'i_carrot', '胡萝卜', 1, '根'),
          recipeItem('r2', 'i_rice', '米饭', 2, '碗'),
        ],
        steps: '1. 土豆胡萝卜切块煮软\n2. 加入咖喱块搅拌至浓稠\n3. 浇在米饭上',
        minutes: 30, servings: 2, createdBy: user.id, createdAt: timestamp,
      },
    ];
    const dishes: Dish[] = [
      { id: 'd1', spaceId: space.id, categoryId: 'c_cn', name: '番茄炒蛋', description: '简单快手', imageUrl: '', tags: ['家常'], recipeIds: ['r1'], createdBy: user.id, createdAt: timestamp },
      { id: 'd2', spaceId: space.id, categoryId: 'c_cn', name: '红烧肉', description: '周末限定', imageUrl: '', tags: ['硬菜'], recipeIds: [], createdBy: user.id, createdAt: timestamp },
      { id: 'd3', spaceId: space.id, categoryId: 'c_jp', name: '咖喱饭', description: '做法简单', imageUrl: '', tags: ['一人食'], recipeIds: ['r2'], createdBy: user.id, createdAt: timestamp },
      { id: 'd4', spaceId: space.id, categoryId: 'c_jp', name: '寿司', description: '需要预约', imageUrl: '', tags: [], recipeIds: [], createdBy: user.id, createdAt: timestamp },
      { id: 'd5', spaceId: space.id, categoryId: 'c_light', name: '鸡胸肉沙拉', description: '低卡', imageUrl: '', tags: ['减脂'], recipeIds: [], createdBy: user.id, createdAt: timestamp },
      { id: 'd6', spaceId: space.id, categoryId: 'c_light', name: '牛肉藜麦碗', description: '高蛋白', imageUrl: '', tags: ['减脂'], recipeIds: [], createdBy: user.id, createdAt: timestamp },
    ];
    const history: HistoryEntry[] = [
      { id: 'h_vote_seed', spaceId: space.id, date: this.today(), source: 'VOTE', dishId: 'd1', dishName: '番茄炒蛋', createdAt: timestamp },
      { id: 'h_wheel_seed', spaceId: space.id, date: this.yesterday(), source: 'WHEEL', dishId: 'd5', dishName: '鸡胸肉沙拉', createdAt: timestamp },
    ];
    this.write(K.users, [admin, user]);
    this.write(K.spaces, [space]);
    this.write(K.members, [this.memberRecord(space.id, user.id, true, true, 'OWNER')]);
    this.write(K.categories, categories);
    this.write(K.ingredients, ingredients);
    this.write(K.recipes, recipes);
    this.write(K.dishes, dishes);
    this.write(K.votes, []);
    this.write(K.history, history);
  }
}
