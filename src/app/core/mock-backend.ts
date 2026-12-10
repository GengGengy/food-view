import { Injectable } from '@angular/core';
import { Observable, delay, of, throwError } from 'rxjs';
import {
  AdminUserPatch,
  AppMessage,
  AuthResponse,
  Category,
  CreateMessageRequest,
  CreateSpaceRequest,
  CreateVoteRequest,
  Dish,
  DishInput,
  HistoryEntry,
  IngredientItem,
  IngredientKind,
  LoginRequest,
  PageQuery,
  ProfilePatch,
  Paged,
  Recipe,
  RecipeInput,
  RecipeItem,
  RegisterRequest,
  Space,
  SpaceMember,
  Unit,
  UpdateSpaceRequest,
  User,
  UserDirectoryItem,
  Vote,
  VoteResult,
  VoteSource,
  VoteSubmitRequest,
  VoteChoiceInput,
  WheelConfig,
} from './models';

type UserRecord = User & { password: string };
type SpaceRecord = {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
type Session = { token: string; userId: string };
type WheelItem = { spaceId: string; dishId: string; sortOrder: number; updatedBy: string; updatedAt: string };

const K = {
  schema: 'fv_schema_version',
  users: 'fv_users',
  spaces: 'fv_spaces',
  members: 'fv_members',
  categories: 'fv_categories',
  ingredients: 'fv_ingredients',
  units: 'fv_units',
  recipes: 'fv_recipes',
  dishes: 'fv_dishes',
  votes: 'fv_votes',
  history: 'fv_history',
  messages: 'fv_messages',
  wheel: 'fv_wheel_items',
  codes: 'fv_verify_codes',
  session: 'fv_mock_session',
  token: 'fv_token',
  storedUser: 'fv_user',
  /** 模拟后端的 Redis：refresh token -> 用户与过期时间 */
  refreshTokens: 'fv_refresh_tokens',
};

const UNIT_SEED: Array<[string, string, IngredientKind | 'ALL']> = [
  ['un_piece', '个', 'FOOD'],
  ['un_gram', '克', 'ALL'],
  ['un_kg', '千克', 'ALL'],
  ['un_ml', '毫升', 'ALL'],
  ['un_bowl', '碗', 'FOOD'],
  ['un_root', '根', 'FOOD'],
  ['un_block', '块', 'ALL'],
  ['un_slice', '片', 'ALL'],
  ['un_spoon', '勺', 'ALL'],
  ['un_teaspoon', '茶匙', 'ALL'],
  ['un_serving', '份', 'ALL'],
  ['un_pack', '包', 'ALL'],
  ['un_pinch', '把', 'FOOD'],
  ['un_grain', '颗', 'FOOD'],
  ['un_bottle', '瓶', 'SEASONING'],
];

/**
 * 无后端时使用的本地模拟层：数据存 localStorage，接口语义与真实后端一致（含分页/搜索）。
 * 后端就绪后把 environment.useMock 改成 false 即可，无需改页面代码。
 */
@Injectable({ providedIn: 'root' })
export class MockBackend {
  constructor() {
    if (localStorage.getItem(K.schema) !== '7') {
      Object.values(K)
        .filter((key) => key !== K.schema)
        .forEach((key) => localStorage.removeItem(key));
      Object.keys(localStorage)
        .filter((key) => key.startsWith('fv_wheel_'))
        .forEach((key) => localStorage.removeItem(key));
      localStorage.setItem(K.schema, '7');
    }
    this.seed();
  }

  // ==================== 认证与账号 ====================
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
      allowEmail: true,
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

  /** 模拟刷新接口：校验 Redis 中的 refresh token，轮换后返回新令牌 */
  refreshToken(refreshToken: string): Observable<AuthResponse> {
    const store = this.read<Record<string, { userId: string; expiresAt: number }>>(K.refreshTokens, {});
    const entry = store[refreshToken];
    if (!entry || entry.expiresAt < Date.now()) {
      if (entry) {
        delete store[refreshToken];
        this.write(K.refreshTokens, store);
      }
      return this.fail('登录已失效，请重新登录', 401);
    }
    const user = this.users().find((u) => u.id === entry.userId);
    if (!user) {
      delete store[refreshToken];
      this.write(K.refreshTokens, store);
      return this.fail('登录已失效，请重新登录', 401);
    }
    // 轮换：旧 refresh token 立即失效
    delete store[refreshToken];
    this.write(K.refreshTokens, store);
    return this.ok(this.signIn(user));
  }

  logout(refreshToken: string): Observable<void> {
    const store = this.read<Record<string, { userId: string; expiresAt: number }>>(K.refreshTokens, {});
    if (store[refreshToken]) {
      delete store[refreshToken];
      this.write(K.refreshTokens, store);
    }
    return this.ok(undefined);
  }

  me(userId: string): Observable<User> {
    const user = this.users().find((u) => u.id === userId);
    if (!user) return this.fail('登录已失效，请重新登录', 401);
    return this.ok(this.publicUser(user));
  }

  updateProfile(userId: string, patch: ProfilePatch): Observable<User> {
    const users = this.users();
    const user = users.find((u) => u.id === userId);
    if (!user) return this.fail('登录已失效，请重新登录', 401);
    if (patch.displayName !== undefined) user.displayName = patch.displayName.trim() || user.displayName;
    if (patch.password !== undefined) {
      if (patch.password.length < 6) return this.fail('密码至少 6 位', 400);
      user.password = patch.password;
    }
    if (patch.allowEmail !== undefined) user.allowEmail = patch.allowEmail;
    this.write(K.users, users);
    this.write(
      K.members,
      this.members().map((m) => (m.userId === userId ? { ...m, displayName: user.displayName } : m)),
    );
    return this.ok(this.publicUser(user));
  }

  listUsers(adminId: string, query: PageQuery = {}): Observable<Paged<User>> {
    if (!this.isAdmin(adminId)) return this.fail('需要系统管理员权限', 403);
    const keyword = (query.search ?? '').trim().toLowerCase();
    const all = this.users()
      .filter((u) => !keyword || u.email.includes(keyword) || u.displayName.toLowerCase().includes(keyword))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((u) => this.publicUser(u));
    return this.ok(this.page(all, query));
  }

  /** 全局用户目录：供共享成员选择，只暴露名称/邮箱/是否管理员 */
  listDirectory(userId: string, query: PageQuery = {}): Observable<Paged<UserDirectoryItem>> {
    if (!this.users().some((u) => u.id === userId)) return this.fail('登录已失效', 401);
    const keyword = (query.search ?? '').trim().toLowerCase();
    const admin = this.isAdmin(userId);
    const all = this.users()
      // 非管理员看不到系统管理员账号
      .filter((u) => admin || !u.isAdmin)
      .filter((u) => !keyword || u.email.includes(keyword) || u.displayName.toLowerCase().includes(keyword))
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map((u) => ({ id: u.id, email: u.email, displayName: u.displayName, isAdmin: u.isAdmin }));
    return this.ok(this.page(all, query));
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
      allowEmail: true,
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
    this.write(
      K.members,
      this.members().map((m) =>
        m.userId === userId ? { ...m, displayName: user.displayName, email: user.email } : m,
      ),
    );
    return this.ok(this.publicUser(user));
  }

  deleteUser(adminId: string, userId: string): Observable<void> {
    if (!this.isAdmin(adminId)) return this.fail('需要系统管理员权限', 403);
    if (userId === adminId) return this.fail('不能删除自己的账号', 400);
    const users = this.users();
    if (!users.some((u) => u.id === userId)) return this.fail('账号不存在', 404);
    this.write(K.users, users.filter((u) => u.id !== userId));
    this.write(K.members, this.members().filter((m) => m.userId !== userId));
    const votes = this.votes().map((v) => ({
      ...v,
      memberIds: (v.memberIds ?? []).filter((id) => id !== userId),
      results: v.results.filter((r) => r.userId !== userId),
    }));
    this.write(K.votes, votes);
    votes.forEach((v) => this.syncVoteWinners(v));
    return this.ok(undefined);
  }

  // ==================== 单位表（全局，可维护） ====================
  listUnits(query: PageQuery = {}): Observable<Paged<Unit>> {
    const keyword = (query.search ?? '').trim().toLowerCase();
    const all = this.units()
      .filter((u) => !keyword || u.name.toLowerCase().includes(keyword))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return this.ok(this.page(all, query));
  }

  createUnit(userId: string, name: string, kind: IngredientKind | 'ALL'): Observable<Unit> {
    if (!this.users().some((u) => u.id === userId)) return this.fail('登录已失效', 401);
    const trimmed = name.trim();
    if (!trimmed) return this.fail('请输入单位名称', 400);
    if (this.units().some((u) => u.name === trimmed)) return this.fail('该单位已存在', 409);
    const unit: Unit = { id: this.uid('un'), name: trimmed, kind, createdAt: this.now() };
    const list = this.units();
    list.push(unit);
    this.write(K.units, list);
    return this.ok(unit);
  }

  deleteUnit(userId: string, unitId: string): Observable<void> {
    if (!this.users().some((u) => u.id === userId)) return this.fail('登录已失效', 401);
    if (this.ingredients().some((i) => i.unitId === unitId)) return this.fail('该单位已被食材使用，无法删除', 409);
    this.write(K.units, this.units().filter((u) => u.id !== unitId));
    return this.ok(undefined);
  }

  // ==================== 空间 ====================
  listSpaces(userId: string, query: PageQuery = {}): Observable<Paged<Space>> {
    const keyword = (query.search ?? '').trim().toLowerCase();
    const all = this.spaces()
      .filter((s) => !s.deletedAt && this.canRead(s.id, userId))
      .filter((s) => !keyword || s.name.toLowerCase().includes(keyword) || s.description.toLowerCase().includes(keyword))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((s) => this.toSpace(s, userId));
    return this.ok(this.page(all, query));
  }

  listTrash(userId: string, query: PageQuery = {}): Observable<Paged<Space>> {
    const keyword = (query.search ?? '').trim().toLowerCase();
    const all = this.spaces()
      .filter((s) => !!s.deletedAt)
      // 创建人、系统管理员可管理；其他成员也能看到共享给自己的废弃空间（只读）
      .filter((s) => this.canRead(s.id, userId))
      .filter((s) => !keyword || s.name.toLowerCase().includes(keyword))
      .sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''))
      .map((s) => this.toSpace(s, userId));
    return this.ok(this.page(all, query));
  }

  createSpace(userId: string, body: CreateSpaceRequest): Observable<Space> {
    const sourceId = body.copyFromSpaceId;
    if (sourceId) {
      const source = this.spaces().find((s) => s.id === sourceId);
      if (!source || source.deletedAt || !this.canRead(sourceId, userId)) return this.fail('源空间不存在或无访问权限', 403);
    }
    const timestamp = this.now();
    const space: SpaceRecord = {
      id: this.uid('s'),
      name: body.name.trim(),
      description: body.description.trim(),
      ownerId: userId,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    };
    const spaces = this.spaces();
    spaces.push(space);
    this.write(K.spaces, spaces);

    const members = this.members();
    members.push(this.memberRecord(space.id, userId, true, 'OWNER'));

    if (sourceId) {
      const categoryMap = new Map<string, string>();
      this.categories()
        .filter((c) => c.spaceId === sourceId)
        .forEach((c) => {
          const id = this.uid('c');
          categoryMap.set(c.id, id);
          this.write(K.categories, [...this.categories(), { ...c, id, spaceId: space.id }]);
        });

      const ingredientMap = new Map<string, string>();
      this.ingredients()
        .filter((i) => i.spaceId === sourceId)
        .forEach((i) => {
          const id = this.uid('i');
          ingredientMap.set(i.id, id);
          this.write(K.ingredients, [
            ...this.ingredients(),
            { ...i, id, spaceId: space.id, createdBy: userId, createdAt: timestamp },
          ]);
        });

      const dishMap = new Map<string, string>();
      this.dishes()
        .filter((d) => d.spaceId === sourceId)
        .forEach((d) => {
          const id = this.uid('d');
          dishMap.set(d.id, id);
          this.write(K.dishes, [
            ...this.dishes(),
            {
              ...d,
              id,
              spaceId: space.id,
              categoryId: categoryMap.get(d.categoryId) ?? '',
              recipeIds: [],
              recipeTitles: [],
              createdBy: userId,
              createdAt: timestamp,
              updatedAt: timestamp,
            },
          ]);
        });

      this.recipes()
        .filter((r) => r.spaceId === sourceId)
        .forEach((r) => {
          const id = this.uid('r');
          const copied: Recipe = {
            ...r,
            id,
            spaceId: space.id,
            dishId: dishMap.get(r.dishId) ?? '',
            createdBy: userId,
            createdAt: timestamp,
            items: r.items.map((item) => ({
              ...item,
              id: this.uid('ri'),
              recipeId: id,
              itemId: ingredientMap.get(item.itemId) ?? item.itemId,
            })),
          };
          this.write(K.recipes, [...this.recipes(), copied]);
        });

      this.write(
        K.dishes,
        this.dishes().map((d) => {
          if (d.spaceId !== space.id) return d;
          const recipeIds = this.recipes().filter((r) => r.dishId === d.id).map((r) => r.id);
          return { ...d, recipeIds, recipeTitles: this.recipeTitles(recipeIds) };
        }),
      );

      this.members()
        .filter((m) => m.spaceId === sourceId && m.role !== 'OWNER' && m.userId !== userId)
        .forEach((m) => {
          members.push({
            ...m,
            id: this.uid('m'),
            spaceId: space.id,
            role: 'MEMBER',
            createdAt: timestamp,
          });
        });
    }

    this.write(K.members, members);
    return this.ok(this.toSpace(space, userId));
  }

  getSpace(spaceId: string, userId: string): Observable<Space> {
    const space = this.spaces().find((s) => s.id === spaceId);
    if (!space || !this.canRead(spaceId, userId)) return this.fail('空间不存在或无访问权限', 403);
    if (space.deletedAt && !this.isAdmin(userId) && space.ownerId !== userId) {
      return this.fail('空间已删除', 404);
    }
    return this.ok(this.toSpace(space, userId));
  }

  updateSpace(spaceId: string, userId: string, patch: UpdateSpaceRequest): Observable<Space> {
    const spaces = this.spaces();
    const space = spaces.find((s) => s.id === spaceId);
    if (!space) return this.fail('空间不存在', 404);
    if (space.ownerId !== userId) return this.fail('只有空间创建人可以编辑空间', 403);
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) return this.fail('空间名称不能为空', 400);
      space.name = name;
    }
    if (patch.description !== undefined) space.description = patch.description.trim();
    space.updatedAt = this.now();
    this.write(K.spaces, spaces);
    return this.ok(this.toSpace(space, userId));
  }

  deleteSpace(spaceId: string, userId: string): Observable<void> {
    const spaces = this.spaces();
    const space = spaces.find((s) => s.id === spaceId);
    if (!space) return this.fail('空间不存在', 404);
    if (space.ownerId !== userId) {
      return this.fail('只有空间创建人可以删除空间', 403);
    }
    space.deletedAt = this.now();
    space.updatedAt = space.deletedAt;
    this.write(K.spaces, spaces);
    return this.ok(undefined);
  }

  restoreSpace(spaceId: string, userId: string): Observable<Space> {
    const spaces = this.spaces();
    const space = spaces.find((s) => s.id === spaceId);
    if (!space) return this.fail('空间不存在', 404);
    if (!this.isAdmin(userId) && space.ownerId !== userId) {
      return this.fail('只有创建者或管理员可以恢复空间', 403);
    }
    space.deletedAt = null;
    space.updatedAt = this.now();
    this.write(K.spaces, spaces);
    return this.ok(this.toSpace(space, userId));
  }

  // ==================== 共享成员 ====================
  listMembers(spaceId: string, userId: string, query: PageQuery = {}): Observable<Paged<SpaceMember>> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    const keyword = (query.search ?? '').trim().toLowerCase();
    const all = this.members()
      .filter((m) => m.spaceId === spaceId)
      .filter((m) => !keyword || m.email.includes(keyword) || m.displayName.toLowerCase().includes(keyword))
      .sort((a, b) => (a.role === b.role ? a.createdAt.localeCompare(b.createdAt) : a.role === 'OWNER' ? -1 : 1));
    return this.ok(this.page(all, query));
  }

  addMember(
    spaceId: string,
    userId: string,
    targetUserId: string,
    canManage: boolean,
  ): Observable<SpaceMember> {
    if (!this.canManage(spaceId, userId)) return this.fail('需要空间配置权限', 403);
    const target = this.users().find((u) => u.id === targetUserId);
    if (!target) return this.fail('用户不存在', 404);
    if (target.id === userId) return this.fail('不能添加自己为共享成员', 400);
    const members = this.members();
    const existing = members.find((m) => m.spaceId === spaceId && m.userId === target.id);
    if (existing) {
      existing.canManage = canManage;
      existing.canView = true;
      existing.displayName = target.displayName;
      existing.email = target.email;
      this.write(K.members, members);
      return this.ok(existing);
    }
    const member = this.memberRecord(spaceId, target.id, canManage, 'MEMBER');
    members.push(member);
    this.write(K.members, members);
    this.pushMessage({
      scope: 'USER',
      userId: target.id,
      spaceId,
      title: `你已加入空间「${this.spaces().find((s) => s.id === spaceId)?.name ?? ''}」`,
      body: canManage ? '你现在可以浏览并配置该空间的内容。' : '你现在可以浏览该空间的内容。',
      createdBy: userId,
      link: `/spaces/${spaceId}/dishes`,
    });
    return this.ok(member);
  }

  updateMember(
    spaceId: string,
    memberId: string,
    userId: string,
    canManage: boolean,
    note: string,
  ): Observable<SpaceMember> {
    const space = this.spaces().find((s) => s.id === spaceId);
    if (!space) return this.fail('空间不存在', 404);
    if (!this.isAdmin(userId) && space.ownerId !== userId) return this.fail('只有创建者或管理员可以调整成员权限', 403);
    const members = this.members();
    const member = members.find((m) => m.id === memberId && m.spaceId === spaceId);
    if (!member) return this.fail('成员不存在', 404);
    if (member.role === 'OWNER' && canManage !== member.canManage) {
      return this.fail('创建者权限不可修改', 403);
    }
    member.canView = true;
    member.canManage = canManage;
    if (note !== undefined) member.note = note.trim();
    this.write(K.members, members);
    return this.ok(member);
  }

  removeMember(spaceId: string, memberId: string, userId: string): Observable<void> {
    const space = this.spaces().find((s) => s.id === spaceId);
    if (!space) return this.fail('空间不存在', 404);
    if (!this.isAdmin(userId) && space.ownerId !== userId) return this.fail('只有创建者或管理员可以移除成员', 403);
    const member = this.members().find((m) => m.id === memberId && m.spaceId === spaceId);
    if (member?.role === 'OWNER') return this.fail('不能移除创建者', 403);
    this.write(K.members, this.members().filter((m) => !(m.id === memberId && m.spaceId === spaceId)));
    return this.ok(undefined);
  }

  // ==================== 分类 ====================
  listCategories(spaceId: string, userId: string, query: PageQuery = {}): Observable<Paged<Category>> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    const all = this.categories()
      .filter((c) => c.spaceId === spaceId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    return this.ok(this.page(all, query));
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
    this.write(K.recipes, this.recipes().filter((r) => !dishIds.includes(r.dishId)));
    this.pruneDeletedDishes(dishIds);
    return this.ok(undefined);
  }

  // ==================== 基础食品/调料 ====================
  listIngredients(
    spaceId: string,
    userId: string,
    query: PageQuery & { kind?: IngredientKind } = {},
  ): Observable<Paged<IngredientItem>> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    const keyword = (query.search ?? '').trim().toLowerCase();
    const all = this.ingredients()
      .filter((i) => i.spaceId === spaceId)
      .filter((i) => !query.kind || i.kind === query.kind)
      .filter((i) => !keyword || i.name.toLowerCase().includes(keyword))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return this.ok(this.page(all, query));
  }

  createIngredient(
    spaceId: string,
    userId: string,
    body: { name: string; kind: IngredientKind; unitId: string },
  ): Observable<IngredientItem> {
    if (!this.canManage(spaceId, userId)) return this.fail('需要空间配置权限', 403);
    const name = body.name.trim();
    if (!name) return this.fail('请输入名称', 400);
    if (this.ingredients().some((i) => i.spaceId === spaceId && i.name === name && i.kind === body.kind)) {
      return this.fail('同名食材已存在', 409);
    }
    const unit = this.units().find((u) => u.id === body.unitId);
    if (!unit) return this.fail('请选择有效单位', 400);
    const item: IngredientItem = {
      id: this.uid('i'),
      spaceId,
      name,
      kind: body.kind,
      unitId: unit.id,
      defaultUnit: unit.name,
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
    if (patch.unitId) {
      const unit = this.units().find((u) => u.id === patch.unitId);
      if (!unit) return this.fail('请选择有效单位', 400);
      item.unitId = unit.id;
      item.defaultUnit = unit.name;
    }
    if (patch.name !== undefined) item.name = patch.name.trim() || item.name;
    if (patch.kind !== undefined) item.kind = patch.kind;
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

  // ==================== 菜品（内嵌菜谱） ====================
  listDishes(
    spaceId: string,
    userId: string,
    query: PageQuery & { categoryId?: string } = {},
  ): Observable<Paged<Dish>> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    const keyword = (query.search ?? '').trim().toLowerCase();
    const all = this.dishes()
      .filter((d) => d.spaceId === spaceId)
      .filter((d) => !query.categoryId || d.categoryId === query.categoryId)
      .filter(
        (d) =>
          !keyword ||
          d.name.toLowerCase().includes(keyword) ||
          d.description.toLowerCase().includes(keyword) ||
          d.tags.some((t) => t.toLowerCase().includes(keyword)),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((d) => this.toDish(d));
    return this.ok(this.page(all, query));
  }

  createDish(spaceId: string, userId: string, body: DishInput): Observable<Dish> {
    if (!this.canManage(spaceId, userId)) return this.fail('需要空间配置权限', 403);
    if (!body.categoryId || !this.categories().some((c) => c.id === body.categoryId && c.spaceId === spaceId)) {
      return this.fail('请选择有效的菜品分类', 400);
    }
    if (!body.name.trim()) return this.fail('请填写菜名', 400);
    const timestamp = this.now();
    const dish: Dish = {
      id: this.uid('d'),
      spaceId,
      categoryId: body.categoryId,
      name: body.name.trim(),
      description: body.description ?? '',
      tags: body.tags ?? [],
      recipeIds: [],
      recipeTitles: [],
      createdBy: userId,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const dishes = this.dishes();
    dishes.push(dish);
    this.write(K.dishes, dishes);
    const recipes = this.recipes();
    (body.recipes ?? []).forEach((input) => recipes.push(this.buildRecipe(spaceId, dish.id, userId, input)));
    this.write(K.recipes, recipes);
    return this.ok(this.syncDishRecipes(dish));
  }

  updateDish(dishId: string, userId: string, body: DishInput): Observable<Dish> {
    const dishes = this.dishes();
    const dish = dishes.find((d) => d.id === dishId);
    if (!dish || !this.canManage(dish.spaceId, userId)) return this.fail('无操作权限', 403);
    if (body.categoryId && !this.categories().some((c) => c.id === body.categoryId && c.spaceId === dish.spaceId)) {
      return this.fail('请选择有效的菜品分类', 400);
    }
    dish.categoryId = body.categoryId || dish.categoryId;
    dish.name = body.name?.trim() || dish.name;
    dish.description = body.description ?? dish.description;
    dish.tags = body.tags ?? dish.tags;
    dish.updatedAt = this.now();
    this.write(K.dishes, dishes);

    const recipes = this.recipes();
    const keptIds = new Set<string>();
    (body.recipes ?? []).forEach((input) => {
      if (input.id) {
        const existing = recipes.find((r) => r.id === input.id && r.dishId === dishId);
        if (existing) {
          Object.assign(existing, {
            title: input.title.trim() || existing.title,
            note: input.note ?? '',
            steps: input.steps ?? '',
            minutes: input.minutes ?? 0,
            servings: input.servings ?? 0,
            items: this.buildRecipeItems(existing.id, dish.spaceId, input.items),
          });
          keptIds.add(existing.id);
          return;
        }
      }
      const created = this.buildRecipe(dish.spaceId, dish.id, userId, input);
      recipes.push(created);
      keptIds.add(created.id);
    });
    const filtered = recipes.filter((r) => r.dishId !== dishId || keptIds.has(r.id));
    this.write(K.recipes, filtered);
    return this.ok(this.syncDishRecipes(dish));
  }

  deleteDish(dishId: string, userId: string): Observable<void> {
    const dish = this.dishes().find((d) => d.id === dishId);
    if (!dish || !this.canManage(dish.spaceId, userId)) return this.fail('无操作权限', 403);
    this.write(K.dishes, this.dishes().filter((d) => d.id !== dishId));
    this.write(K.recipes, this.recipes().filter((r) => r.dishId !== dishId));
    this.pruneDeletedDishes([dishId]);
    return this.ok(undefined);
  }

  listRecipesByDish(dishId: string, userId: string): Observable<Recipe[]> {
    const dish = this.dishes().find((d) => d.id === dishId);
    if (!dish || !this.canRead(dish.spaceId, userId)) return this.fail('无访问权限', 403);
    return this.ok(this.recipes().filter((r) => r.dishId === dishId));
  }

  // ==================== 转盘（按空间持久化） ====================
  getWheelConfig(spaceId: string, userId: string): Observable<WheelConfig> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    const items = this.wheel().filter((w) => w.spaceId === spaceId).sort((a, b) => a.sortOrder - b.sortOrder);
    const dishes = items
      .map((item) => this.dishes().find((d) => d.id === item.dishId))
      .filter((d): d is Dish => !!d)
      .map((d) => ({ id: d.id, name: d.name, categoryId: d.categoryId }));
    return this.ok({
      spaceId,
      dishIds: items.map((item) => item.dishId),
      dishes,
      updatedBy: items[0]?.updatedBy ?? '',
      updatedAt: items[0]?.updatedAt ?? '',
    });
  }

  saveWheelConfig(spaceId: string, userId: string, dishIds: string[]): Observable<WheelConfig> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    if (dishIds.length > 200) return this.fail('转盘最多 200 道菜', 400);
    const unique = [...new Set(dishIds)];
    const valid = unique.every((id) => this.dishes().some((d) => d.id === id && d.spaceId === spaceId));
    if (!valid) return this.fail('存在不属于该空间的菜品', 400);
    const timestamp = this.now();
    const items: WheelItem[] = unique.map((dishId, index) => ({
      spaceId,
      dishId,
      sortOrder: index,
      updatedBy: userId,
      updatedAt: timestamp,
    }));
    this.write(K.wheel, [...this.wheel().filter((w) => w.spaceId !== spaceId), ...items]);
    return this.getWheelConfig(spaceId, userId);
  }

  // ==================== 投票 ====================
  listVotes(spaceId: string, userId: string, query: PageQuery = {}): Observable<Paged<Vote>> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    const keyword = (query.search ?? '').trim().toLowerCase();
    const all = this.votes()
      .filter((v) => v.spaceId === spaceId)
      .filter((v) => !keyword || v.title.toLowerCase().includes(keyword) || (v.note ?? '').toLowerCase().includes(keyword))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((v) => this.clone(v));
    return this.ok(this.page(all, query));
  }

  activeVote(spaceId: string, userId: string): Observable<Vote | null> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    const vote = this.votes()
      .filter((v) => v.spaceId === spaceId && v.status === 'OPEN' && (!v.deadline || new Date(v.deadline).getTime() > Date.now()))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return this.ok(vote ? this.clone(vote) : null);
  }

  createVote(spaceId: string, userId: string, body: CreateVoteRequest): Observable<Vote> {
    if (!this.canManage(spaceId, userId)) return this.fail('需要空间配置权限', 403);
    // dishIds 为空 = 全选 categoryIds 范围内的全部菜品；categoryIds 也为空 = 全空间菜品
    const categoryIds = body.categoryIds ?? [];
    const dishIds = body.dishIds?.length
      ? body.dishIds
      : this.dishes()
          .filter((d) => d.spaceId === spaceId)
          .filter((d) => !categoryIds.length || categoryIds.includes(d.categoryId))
          .map((d) => d.id);
    if (!dishIds.length) return this.fail('当前范围下没有可选的菜品', 400);
    if (!body.deadline || new Date(body.deadline).getTime() <= Date.now()) {
      return this.fail('请选择有效的结束时间（需晚于当前时间）', 400);
    }
    const allowedIds = new Set(this.members().filter((m) => m.spaceId === spaceId).map((m) => m.userId));
    const memberIds = body.memberIds ?? [];
    if (!memberIds.length) return this.fail('请选择参与成员', 400);
    if (memberIds.some((id) => !allowedIds.has(id))) {
      return this.fail('参与成员必须是空间内成员', 400);
    }
    const topN = Math.max(1, body.topN || 1);
    // 每人必须选择 topN + 1 道，候选菜数量至少要比入选菜数多 1
    if (dishIds.length < topN + 1) {
      return this.fail(`候选菜数量需至少 ${topN + 1} 道（当前 ${dishIds.length} 道）`, 400);
    }
    const author = this.users().find((u) => u.id === userId);
    const vote: Vote = {
      id: this.uid('v'),
      spaceId,
      title: body.title.trim() || '今日投票',
      note: (body.note ?? '').trim(),
      voteDate: body.voteDate,
      deadline: new Date(body.deadline).toISOString(),
      createdBy: userId,
      createdByName: author?.displayName ?? '',
      createdAt: this.now(),
      status: 'OPEN',
      categoryIds,
      dishIds,
      topN,
      memberIds,
      winners: [],
      results: [],
    };
    const list = this.votes();
    list.push(vote);
    this.write(K.votes, list);
    // 给每位参与成员发送站内通知；邮件由真实后端按 memberIds 发送
    memberIds.forEach((targetId) => {
      this.pushMessage({
        scope: 'USER',
        userId: targetId,
        spaceId,
        title: `新的投票：${vote.title}`,
        body: `截止时间 ${this.formatDateTime(vote.deadline)}，请及时参与投票。`,
        createdBy: userId,
        link: `/spaces/${spaceId}/votes/${vote.id}`,
      });
    });
    console.info('[Mock] 投票已发起，真实后端应向参与成员发送邮件邀请');
    return this.ok(this.clone(vote));
  }

  getVote(voteId: string, userId: string): Observable<Vote> {
    const vote = this.votes().find((v) => v.id === voteId);
    if (!vote) return this.fail('投票不存在', 404);
    if (!this.canRead(vote.spaceId, userId)) return this.fail('无访问权限', 403);
    return this.ok(this.clone(vote));
  }

  submitVoteResult(voteId: string, userId: string, body: VoteSubmitRequest): Observable<Vote> {
    const votes = this.votes();
    const vote = votes.find((v) => v.id === voteId);
    if (!vote) return this.fail('投票不存在', 404);
    if (!this.canRead(vote.spaceId, userId)) return this.fail('无访问权限', 403);
    if (vote.status !== 'OPEN') return this.fail('投票已结束，不能再修改选择', 409);
    if (vote.deadline && new Date(vote.deadline).getTime() <= Date.now()) {
      return this.fail('投票已截止，不能再修改选择', 409);
    }
    if ((vote.memberIds?.length ?? 0) > 0 && !vote.memberIds.includes(userId)) {
      return this.fail('你不在此次投票的参与名单中', 403);
    }

    // 兼容三种入参：多选 choices > dishIds > 转盘单菜 dishId
    const choices: VoteChoiceInput[] = body.choices?.length
      ? body.choices
      : body.dishIds?.length
        ? body.dishIds.map((dishId) => ({ dishId, recipeId: body.recipeId }))
        : body.dishId
          ? [{ dishId: body.dishId, recipeId: body.recipeId }]
          : [];
    const unique = [...new Map(choices.map((choice) => [choice.dishId, choice])).values()];
    if (!unique.length) return this.fail('请至少选择一道菜', 400);
    // 手动/自动保存的多选投票必须恰好选择 topN + 1 道；转盘单菜结果不受此限制
    if (body.source === 'SELECT' && unique.length !== vote.topN + 1) {
      return this.fail(`只能选择 ${vote.topN + 1} 道菜（当前 ${unique.length} 道）`, 400);
    }

    const resolved: Array<{ dish: Dish; recipeId: string; recipeName: string }> = [];
    for (const choice of unique) {
      const dish = this.dishes().find((d) => d.id === choice.dishId && d.spaceId === vote.spaceId);
      if (!dish || !vote.dishIds.includes(choice.dishId)) return this.fail('菜品不在本次投票范围内', 400);
      const recipe = choice.recipeId
        ? this.recipes().find((r) => r.id === choice.recipeId && r.dishId === dish.id)
        : undefined;
      if (choice.recipeId && !recipe) return this.fail('所选菜谱不属于该菜品', 400);
      resolved.push({ dish, recipeId: recipe?.id ?? '', recipeName: recipe?.title ?? '' });
    }

    const user = this.users().find((u) => u.id === userId);
    const previous = vote.results
      .filter((r) => r.userId === userId)
      .map((r) => `${r.dishId}|${r.recipeId ?? ''}|${r.note ?? ''}|${r.source}`)
      .sort()
      .join(';');
    const next = resolved
      .map((r) => `${r.dish.id}|${r.recipeId}|${body.note ?? ''}|${body.source}`)
      .sort()
      .join(';');

    if (previous !== next) {
      this.recordResults(
        vote,
        userId,
        user?.email ?? userId,
        user?.displayName ?? '',
        resolved,
        body.source,
        body.note ?? '',
      );
      this.syncVoteWinners(vote);
      this.write(K.votes, votes);
      this.notifyResult(vote, user?.displayName ?? user?.email ?? '成员');
    }
    return this.ok(this.clone(vote));
  }

  closeVote(voteId: string, userId: string): Observable<Vote> {
    const votes = this.votes();
    const vote = votes.find((v) => v.id === voteId);
    if (!vote) return this.fail('投票不存在', 404);
    if (!this.canManage(vote.spaceId, userId)) return this.fail('需要空间配置权限', 403);
    vote.status = 'CLOSED';
    this.syncVoteWinners(vote);
    this.write(K.votes, votes);
    return this.ok(this.clone(vote));
  }

  // ==================== 历史记录 ====================
  listHistory(
    spaceId: string,
    userId: string,
    query: PageQuery & { source?: 'VOTE' | 'WHEEL' } = {},
  ): Observable<Paged<HistoryEntry>> {
    if (!this.canRead(spaceId, userId)) return this.fail('无访问权限', 403);
    const keyword = (query.search ?? '').trim().toLowerCase();
    const all = this.history()
      .filter((h) => h.spaceId === spaceId)
      .filter((h) => !query.source || h.source === query.source)
      .filter((h) => !keyword || h.dishName.toLowerCase().includes(keyword))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    return this.ok(this.page(all, query));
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
      createdBy: userId,
      createdAt: this.now(),
    };
    const list = this.history();
    list.push(entry);
    this.write(K.history, list);
    return this.ok(entry);
  }

  // ==================== 消息 ====================
  listMessages(userId: string, query: PageQuery = {}): Observable<Paged<AppMessage>> {
    const keyword = (query.search ?? '').trim().toLowerCase();
    const all = this.visibleMessages(userId)
      .filter((m) => !keyword || m.title.toLowerCase().includes(keyword) || m.body.toLowerCase().includes(keyword))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return this.ok(this.page(all, query));
  }

  unreadCount(userId: string): Observable<number> {
    return this.ok(this.visibleMessages(userId).filter((m) => !m.readBy.includes(userId)).length);
  }

  createMessage(adminId: string, body: CreateMessageRequest): Observable<AppMessage[]> {
    if (!this.isAdmin(adminId)) return this.fail('需要系统管理员权限', 403);
    if (!body.title.trim()) return this.fail('请填写消息标题', 400);
    const author = this.users().find((u) => u.id === adminId);
    const created: AppMessage[] = [];
    const push = (partial: Partial<AppMessage>) =>
      created.push(
        this.pushMessage({
          scope: body.scope,
          title: body.title.trim(),
          body: body.body.trim(),
          createdBy: adminId,
          createdByName: author?.displayName ?? '系统管理员',
          link: body.link,
          ...partial,
        }),
      );
    if (body.scope === 'GLOBAL' && !body.userIds?.length) {
      push({});
    } else if (body.scope === 'SPACE') {
      const space = this.spaces().find((s) => s.id === body.spaceId);
      if (!space) return this.fail('请选择有效空间', 400);
      if (body.userIds?.length) {
        body.userIds.forEach((uid) => push({ scope: 'USER', userId: uid, spaceId: space.id, spaceName: space.name }));
      } else {
        push({ spaceId: space.id, spaceName: space.name });
      }
    } else {
      if (!body.userIds?.length) return this.fail('请选择接收用户', 400);
      const space = body.spaceId ? this.spaces().find((s) => s.id === body.spaceId) : undefined;
      body.userIds.forEach((uid) => push({ scope: 'USER', userId: uid, spaceId: space?.id, spaceName: space?.name }));
    }
    return this.ok(created);
  }

  markMessageRead(userId: string, messageId: string): Observable<void> {
    const list = this.messages();
    const message = list.find((m) => m.id === messageId);
    if (message && !message.readBy.includes(userId)) {
      message.readBy = [...message.readBy, userId];
      this.write(K.messages, list);
    }
    return this.ok(undefined);
  }

  markAllMessagesRead(userId: string): Observable<void> {
    this.write(
      K.messages,
      this.messages().map((m) =>
        this.isVisible(m, userId) && !m.readBy.includes(userId) ? { ...m, readBy: [...m.readBy, userId] } : m,
      ),
    );
    return this.ok(undefined);
  }

  // ==================== 内部工具 ====================
  private toDish(dish: Dish): Dish {
    const recipes = this.recipes().filter((r) => r.dishId === dish.id);
    return { ...dish, recipeIds: recipes.map((r) => r.id), recipeTitles: recipes.map((r) => r.title) };
  }

  private syncDishRecipes(dish: Dish): Dish {
    const recipes = this.recipes().filter((r) => r.dishId === dish.id);
    const updated: Dish = {
      ...dish,
      recipeIds: recipes.map((r) => r.id),
      recipeTitles: recipes.map((r) => r.title),
    };
    this.write(K.dishes, this.dishes().map((d) => (d.id === dish.id ? updated : d)));
    return updated;
  }

  private buildRecipe(spaceId: string, dishId: string, userId: string, input: RecipeInput): Recipe {
    const id = this.uid('r');
    return {
      id,
      spaceId,
      dishId,
      title: input.title.trim() || '未命名菜谱',
      note: input.note ?? '',
      items: this.buildRecipeItems(id, spaceId, input.items),
      steps: input.steps ?? '',
      minutes: input.minutes ?? 0,
      servings: input.servings ?? 0,
      createdBy: userId,
      createdAt: this.now(),
    };
  }

  private buildRecipeItems(recipeId: string, spaceId: string, items: RecipeInput['items']): RecipeItem[] {
    const ingredients = this.ingredients();
    return (items ?? [])
      .filter((i) => i.itemId && Number(i.quantity) > 0)
      .map((i) => {
        const item = ingredients.find((x) => x.id === i.itemId && x.spaceId === spaceId);
        const unit = this.units().find((u) => u.id === i.unitId);
        return {
          id: this.uid('ri'),
          recipeId,
          itemId: i.itemId,
          itemName: item?.name ?? '已删除食材',
          quantity: Number(i.quantity) || 0,
          unitId: unit?.id ?? i.unitId,
          unit: unit?.name ?? i.unit ?? '',
        };
      });
  }

  private recipeTitles(ids: string[]): string[] {
    return ids.map((id) => this.recipes().find((r) => r.id === id)?.title ?? '').filter(Boolean);
  }

  private notifyResult(vote: Vote, who: string): void {
    this.pushMessage({
      scope: 'USER',
      userId: vote.createdBy,
      spaceId: vote.spaceId,
      title: `收到投票结果：${vote.title}`,
      body: `${who} 刚刚提交了选择，可在「每日投票」查看汇总。`,
      createdBy: vote.createdBy,
      link: `/spaces/${vote.spaceId}/votes/${vote.id}`,
    });
  }

  private visibleMessages(userId: string): AppMessage[] {
    return this.messages().filter((m) => this.isVisible(m, userId));
  }

  private isVisible(message: AppMessage, userId: string): boolean {
    if (message.scope === 'GLOBAL') return true;
    if (message.scope === 'USER') return message.userId === userId;
    if (message.scope === 'SPACE') {
      return !!message.spaceId && this.members().some((m) => m.spaceId === message.spaceId && m.userId === userId);
    }
    return false;
  }

  private pushMessage(input: {
    scope: AppMessage['scope'];
    title: string;
    body: string;
    createdBy: string;
    createdByName?: string;
    spaceId?: string;
    spaceName?: string;
    userId?: string;
    link?: string;
  }): AppMessage {
    const author = this.users().find((u) => u.id === input.createdBy);
    const message: AppMessage = {
      id: this.uid('msg'),
      scope: input.scope,
      spaceId: input.spaceId,
      spaceName: input.spaceName ?? this.spaces().find((s) => s.id === input.spaceId)?.name,
      userId: input.userId,
      title: input.title,
      body: input.body,
      createdBy: input.createdBy,
      createdByName: input.createdByName ?? author?.displayName ?? '系统',
      createdAt: this.now(),
      link: input.link,
      readBy: [],
    };
    const list = this.messages();
    list.push(message);
    this.write(K.messages, list);
    return message;
  }

  private recordResults(
    vote: Vote,
    userId: string,
    email: string,
    displayName: string,
    rows: Array<{ dish: Dish; recipeId: string; recipeName: string }>,
    source: VoteSource,
    note: string,
  ): void {
    const timestamp = this.now();
    const results: VoteResult[] = rows.map((row) => ({
      id: this.uid('vr'),
      voteId: vote.id,
      userId,
      email,
      displayName,
      dishId: row.dish.id,
      dishName: row.dish.name,
      source,
      recipeId: row.recipeId,
      recipeName: row.recipeName,
      note,
      createdAt: timestamp,
    }));
    // 一个用户可多选；每次自动保存整体替换该用户的全部选择
    vote.results = [...vote.results.filter((r) => r.userId !== userId), ...results];
  }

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
    this.write(K.wheel, this.wheel().filter((w) => !gone.has(w.dishId)));
  }

  /** 得票最高的前 topN 道菜为今日菜品，并同步到历史记录 */
  private syncVoteWinners(vote: Vote): void {
    const counts = new Map<string, number>();
    for (const result of vote.results) counts.set(result.dishId, (counts.get(result.dishId) ?? 0) + 1);
    const winners = [...vote.dishIds]
      .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || vote.dishIds.indexOf(a) - vote.dishIds.indexOf(b))
      .slice(0, vote.topN);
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

  private page<T>(all: T[], query: PageQuery = {}): Paged<T> {
    const pageSize = Math.min(Math.max(1, query.pageSize ?? 20), 200);
    const page = Math.max(1, query.page ?? 1);
    const total = all.length;
    const start = (page - 1) * pageSize;
    const items = all.slice(start, start + pageSize);
    return { items, total, page, pageSize, hasMore: start + items.length < total };
  }

  private signIn(user: UserRecord): AuthResponse {
    // access token 短期有效（30 分钟）；refresh token 长期有效（7 天）
    const nowSeconds = Math.floor(Date.now() / 1000);
    const payload = {
      sub: user.id,
      email: user.email,
      displayName: user.displayName,
      isAdmin: user.isAdmin,
      iat: nowSeconds,
      exp: nowSeconds + 60 * 30,
    };
    const b64 = (input: string) => {
      const bytes = new TextEncoder().encode(input);
      let binary = '';
      bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
      return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    };
    const token = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(JSON.stringify(payload))}.mock`;

    // refresh token 只存后端（这里用 localStorage 模拟 Redis），不放进 JWT
    const refreshToken = `${this.uid('rt')}${Math.random().toString(36).slice(2, 10)}`;
    const store = this.read<Record<string, { userId: string; expiresAt: number }>>(K.refreshTokens, {});
    store[refreshToken] = { userId: user.id, expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 7 };
    this.write(K.refreshTokens, store);

    this.write(K.session, { token, userId: user.id } satisfies Session);
    return { token, refreshToken, user: this.publicUser(user) };
  }

  private publicUser(user: UserRecord): User {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      createdAt: user.createdAt,
      isAdmin: user.isAdmin,
      allowEmail: user.allowEmail !== false,
    };
  }

  private memberRecord(
    spaceId: string,
    userId: string,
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
      canView: true,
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
    const ownerUser = this.users().find((u) => u.id === space.ownerId);
    return {
      ...space,
      ownerName: ownerUser?.displayName ?? '',
      ownerEmail: ownerUser?.email ?? '',
      myRole: owner ? 'OWNER' : 'MEMBER',
      canView: admin || owner || !!mine,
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
    return this.members().some((m) => m.spaceId === spaceId && m.userId === userId);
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
    // 与后端约定一致：失败时响应体就是纯文本错误信息
    return throwError(() => ({ status, error: message }));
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

  private formatDateTime(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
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
  private units(): Unit[] {
    return this.read<Unit[]>(K.units, []);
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
  private messages(): AppMessage[] {
    return this.read<AppMessage[]>(K.messages, []);
  }
  private wheel(): WheelItem[] {
    return this.read<WheelItem[]>(K.wheel, []);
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
      allowEmail: true,
    };
    const demo: UserRecord = {
      id: 'u_demo',
      email: 'demo@food.dev',
      displayName: '美食家',
      password: '123456',
      createdAt: timestamp,
      isAdmin: false,
      allowEmail: true,
    };
    const lin: UserRecord = {
      id: 'u_lin',
      email: 'lin@food.dev',
      displayName: '小林',
      password: '123456',
      createdAt: timestamp,
      isAdmin: false,
      allowEmail: true,
    };
    const mei: UserRecord = {
      id: 'u_mei',
      email: 'mei@food.dev',
      displayName: '阿美',
      password: '123456',
      createdAt: timestamp,
      isAdmin: false,
      allowEmail: true,
    };
    const units: Unit[] = UNIT_SEED.map(([id, name, kind]) => ({ id, name, kind, createdAt: timestamp }));
    const space: SpaceRecord = {
      id: 's_demo',
      name: '今天吃什么',
      description: '一个用来决定今天吃什么的共享空间',
      ownerId: demo.id,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    };
    const categories: Category[] = [
      { id: 'c_cn', spaceId: space.id, name: '中餐', sortOrder: 0 },
      { id: 'c_jp', spaceId: space.id, name: '日料', sortOrder: 1 },
      { id: 'c_light', spaceId: space.id, name: '轻食', sortOrder: 2 },
    ];
    const ingredient = (id: string, name: string, kind: IngredientKind, unitId: string): IngredientItem => {
      const unit = units.find((u) => u.id === unitId);
      return {
        id,
        spaceId: space.id,
        name,
        kind,
        unitId,
        defaultUnit: unit?.name ?? '',
        createdBy: demo.id,
        createdAt: timestamp,
      };
    };
    const ingredients: IngredientItem[] = [
      ingredient('i_tomato', '番茄', 'FOOD', 'un_piece'),
      ingredient('i_egg', '鸡蛋', 'FOOD', 'un_piece'),
      ingredient('i_potato', '土豆', 'FOOD', 'un_piece'),
      ingredient('i_carrot', '胡萝卜', 'FOOD', 'un_root'),
      ingredient('i_rice', '米饭', 'FOOD', 'un_bowl'),
      ingredient('i_chicken', '鸡胸肉', 'FOOD', 'un_gram'),
      ingredient('i_beef', '牛肉', 'FOOD', 'un_gram'),
      ingredient('i_quinoa', '藜麦', 'FOOD', 'un_gram'),
      ingredient('i_salt', '盐', 'SEASONING', 'un_teaspoon'),
      ingredient('i_sugar', '糖', 'SEASONING', 'un_teaspoon'),
      ingredient('i_soy', '生抽', 'SEASONING', 'un_spoon'),
      ingredient('i_curry', '咖喱块', 'SEASONING', 'un_block'),
      ingredient('i_oil', '食用油', 'SEASONING', 'un_spoon'),
    ];
    const recipeItem = (recipeId: string, itemId: string, quantity: number, unitId: string): RecipeItem => {
      const item = ingredients.find((i) => i.id === itemId);
      const unit = units.find((u) => u.id === unitId);
      return {
        id: this.uid('ri'),
        recipeId,
        itemId,
        itemName: item?.name ?? '',
        quantity,
        unitId,
        unit: unit?.name ?? '',
      };
    };
    const recipes: Recipe[] = [
      {
        id: 'r1',
        spaceId: space.id,
        dishId: 'd1',
        title: '番茄炒蛋',
        note: '清淡微甜，适合夏天和下饭',
        items: [
          recipeItem('r1', 'i_tomato', 2, 'un_piece'),
          recipeItem('r1', 'i_egg', 3, 'un_piece'),
          recipeItem('r1', 'i_salt', 1, 'un_teaspoon'),
          recipeItem('r1', 'i_sugar', 1, 'un_teaspoon'),
        ],
        steps: '1. 鸡蛋打散炒熟盛出\n2. 番茄炒出汁\n3. 倒回鸡蛋翻炒调味',
        minutes: 15,
        servings: 2,
        createdBy: demo.id,
        createdAt: timestamp,
      },
      {
        id: 'r2',
        spaceId: space.id,
        dishId: 'd3',
        title: '日式咖喱饭',
        note: '浓郁微辣，暖胃饱腹',
        items: [
          recipeItem('r2', 'i_curry', 2, 'un_block'),
          recipeItem('r2', 'i_potato', 1, 'un_piece'),
          recipeItem('r2', 'i_carrot', 1, 'un_root'),
          recipeItem('r2', 'i_rice', 2, 'un_bowl'),
        ],
        steps: '1. 土豆胡萝卜切块煮软\n2. 加入咖喱块搅拌至浓稠\n3. 浇在米饭上',
        minutes: 30,
        servings: 2,
        createdBy: demo.id,
        createdAt: timestamp,
      },
    ];
    const dish = (
      id: string,
      categoryId: string,
      name: string,
      description: string,
      tags: string[],
      recipeIds: string[],
    ): Dish => ({
      id,
      spaceId: space.id,
      categoryId,
      name,
      description,
      tags,
      recipeIds,
      recipeTitles: recipeIds.map((rid) => recipes.find((r) => r.id === rid)?.title ?? ''),
      createdBy: demo.id,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    const dishes: Dish[] = [
      dish('d1', 'c_cn', '番茄炒蛋', '简单快手', ['家常'], ['r1']),
      dish('d2', 'c_cn', '红烧肉', '周末限定', ['硬菜'], []),
      dish('d3', 'c_jp', '咖喱饭', '做法简单', ['一人食'], ['r2']),
      dish('d4', 'c_jp', '寿司', '需要预约', [], []),
      dish('d5', 'c_light', '鸡胸肉沙拉', '低卡', ['减脂'], []),
      dish('d6', 'c_light', '牛肉藜麦碗', '高蛋白', ['减脂'], []),
    ];
    const history: HistoryEntry[] = [
      { id: 'h_vote_seed', spaceId: space.id, date: this.today(), source: 'VOTE', dishId: 'd1', dishName: '番茄炒蛋', createdAt: timestamp },
      { id: 'h_wheel_seed', spaceId: space.id, date: this.yesterday(), source: 'WHEEL', dishId: 'd5', dishName: '鸡胸肉沙拉', createdAt: timestamp },
    ];
    const member = (userId: string, canManage: boolean, role: 'OWNER' | 'MEMBER', note: string): SpaceMember => {
      const user = [demo, lin, mei].find((u) => u.id === userId)!;
      return {
        id: this.uid('m'),
        spaceId: space.id,
        userId,
        email: user.email,
        displayName: user.displayName,
        role,
        canView: true,
        canManage,
        note,
        createdAt: timestamp,
      };
    };
    const messages: AppMessage[] = [
      {
        id: 'msg_welcome',
        scope: 'GLOBAL',
        title: '欢迎使用「今天吃什么」',
        body: '在这里创建空间、维护菜品与菜谱、发起每日投票，还能用转盘决定今天的菜单。',
        createdBy: admin.id,
        createdByName: admin.displayName,
        createdAt: timestamp,
        readBy: [],
      },
    ];
    this.write(K.users, [admin, demo, lin, mei]);
    this.write(K.units, units);
    this.write(K.spaces, [space]);
    this.write(
      K.members,
      [member(demo.id, true, 'OWNER', '空间创建者'), member(lin.id, false, 'MEMBER', '负责采购')],
    );
    this.write(K.categories, categories);
    this.write(K.ingredients, ingredients);
    this.write(K.recipes, recipes);
    this.write(K.dishes, dishes);
    this.write(K.votes, []);
    this.write(K.history, history);
    this.write(K.messages, messages);
    this.write(K.wheel, []);
  }
}
