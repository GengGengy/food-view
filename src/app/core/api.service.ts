import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { decodeJwt } from './jwt.util';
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
  ProfilePatch,
  PublicVote,
  Recipe,
  RegisterRequest,
  Space,
  SpaceMember,
  User,
  Vote,
  VoteSubmitRequest,
} from './models';
import { MockBackend } from './mock-backend';

/**
 * ============================ 后端 API 契约 ============================
 * 基础路径见 environment.apiBaseUrl（默认 http://localhost:5000/api）。
 * 所有 /api 请求（除 public 与 auth 注册登录）需带 Authorization: Bearer <jwt>。
 * 权限规则：
 *  - OWNER=创建者；MEMBER 的 canView=浏览权限，canManage=内容配置权限；
 *  - 读取内容需 canView，新增/编辑内容需 canManage；
 *  - isAdmin=true 的系统管理员对【所有空间】拥有 canView + canManage，可增删改任意内容，
 *    后端务必在空间的每个接口中按 isAdmin 放开权限，而不只是列表接口。
 *
 * 认证与账号：
 *   POST /auth/send-code {email}                    -> {email}（后端发验证码邮件，Mock 返回 devCode）
 *   POST /auth/register {email,password,displayName,code} -> {token,user}
 *   POST /auth/login    {email,password}            -> {token,user}
 *   GET  /auth/me                                   -> User
 *   PATCH /auth/me {displayName?,password?}         -> User（邮箱不可改）
 *   GET  /admin/users                               -> User[]（仅管理员）
 *   POST /admin/users {email,password,displayName,isAdmin} -> User（仅管理员）
 *   PATCH /admin/users/:id {email?,displayName?,password?,isAdmin?} -> User（仅管理员）
 *   DELETE /admin/users/:id                         -> 204（仅管理员）
 * 空间：
 *   GET    /spaces                                  -> Space[]（管理员返回全部空间）
 *   POST   /spaces {name,description,copyFromSpaceId?} -> Space
 *          copyFromSpaceId 可选：复制分类/食材库/菜谱/菜品/成员，不复制投票与历史
 *   GET    /spaces/:id                              -> Space
 *   DELETE /spaces/:id                              -> 204（仅创建者 OWNER 或系统管理员可执行，其余返回 403）
 *   Space 对象必须随空间数据同步返回以下展示字段（不要前端自行推断）：
 *     myRole:'OWNER'|'MEMBER'（是否我创建）、canView、canManage（是否可配置）、
 *     memberCount（成员数量，含创建者）、isAdminView（管理员超级视图）。
 *   listSpaces 与 getSpace 返回结构一致。
 *   GET    /spaces/:id/members                      -> SpaceMember[]
 *   POST   /spaces/:id/members {email,canView,canManage,note} -> SpaceMember
 *   PATCH  /spaces/:id/members/:memberId {canView,canManage,note} -> SpaceMember
 *   DELETE /spaces/:id/members/:memberId            -> 204
 * 分类：
 *   GET /spaces/:id/categories -> Category[]
 *   POST /spaces/:id/categories {name} -> Category
 *   PATCH /categories/:id {name} -> Category
 *   DELETE /categories/:id -> 204
 * 基础食品/调料：
 *   GET    /spaces/:id/ingredients -> IngredientItem[]
 *   POST   /spaces/:id/ingredients {name,kind:'FOOD'|'SEASONING',defaultUnit} -> IngredientItem
 *   PATCH  /ingredients/:id {name?,kind?,defaultUnit?} -> IngredientItem
 *   DELETE /ingredients/:id -> 204（同时移除菜谱中对该食材的引用）
 * 菜品：
 *   GET /spaces/:id/dishes -> Dish[]
 *   POST /spaces/:id/dishes {categoryId,name,description,imageUrl,tags,recipeIds:[]} -> Dish
 *   PATCH /dishes/:id {…任意字段} -> Dish
 *   DELETE /dishes/:id -> 204
 *   菜品必须归属一个分类；recipeIds 可为空数组，可绑定多个菜谱。
 * 菜谱：
 *   GET /spaces/:id/recipes -> Recipe[]
 *   POST /spaces/:id/recipes {title,description,items:[{itemId,quantity,unit}],steps,minutes,servings} -> Recipe
 *   PATCH /recipes/:id {…任意字段} -> Recipe
 *   DELETE /recipes/:id -> 204（同时清空绑定菜品的 recipeId）
 * 投票：
 *   GET  /spaces/:id/votes                 -> Vote[]（同一天可有多张投票，按创建时间倒序）
 *   GET  /spaces/:id/votes/active          -> Vote | null（返回最新一张 OPEN 投票）
 *   POST /spaces/:id/votes {title,note,voteDate,deadline,categoryIds,dishIds,topN,memberIds} -> Vote
 *   说明：
 *     - deadline 必填且必须晚于当前时间；同一空间同一天允许发起多次投票（不限制 OPEN 数量）；
 *     - categoryIds 圈定菜品分类范围；memberIds 为参与成员 userId 白名单，为空表示全部成员；
 *     - note 为发起人备注；得票前 topN 道菜为今日菜品，结果变化时更新 winners 并同步历史；
 *     - 后端必须校验 memberIds 中的 id 均为该空间可浏览成员，否则 400。
 *   POST /votes/:id/results {dishId,source:'SELECT'|'WHEEL',recipeId?,note?} -> Vote
 *   POST /votes/:id/close                  -> Vote
 *   GET  /votes/public/:token?userId=...   -> PublicVote（免登录，返回参与成员列表与投票备注）
 *   POST /votes/public/:token/results {dishId,source,recipeId?,note?,userId} -> PublicVote
 *   说明：邮件链接投票必须实名；userId 必须在 vote.memberIds 白名单内（白名单为空时须为空间成员）；
 *         超过 deadline 或 status=CLOSED 时拒绝提交（409）。
 * 历史记录：
 *   GET  /spaces/:id/history               -> HistoryEntry[]（投票入选菜 + 转盘菜）
 *   POST /spaces/:id/history/wheel {dishId} -> HistoryEntry
 *
 * 【邮件职责在后端】创建投票 / 记录结果时，后端给空间成员及发起人发信：
 *   投票邀请：${frontendBaseUrl}/vote/${vote.id}?token=${vote.inviteToken}
 *   结果通知：${frontendBaseUrl}/spaces/${vote.spaceId}/votes?highlight=${vote.id}
 * ======================================================================
 */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private mock = inject(MockBackend);
  private base = environment.apiBaseUrl.replace(/\/$/, '');

  private get useMock(): boolean {
    return environment.useMock;
  }

  private get userId(): string {
    return decodeJwt(localStorage.getItem('fv_token'))?.sub ?? '';
  }

  sendCode(email: string): Observable<{ email: string; devCode?: string }> {
    return this.useMock
      ? this.mock.sendCode(email)
      : this.http.post<{ email: string }>(`${this.base}/auth/send-code`, { email });
  }

  register(body: RegisterRequest): Observable<AuthResponse> {
    return this.useMock ? this.mock.register(body) : this.http.post<AuthResponse>(`${this.base}/auth/register`, body);
  }

  login(body: LoginRequest): Observable<AuthResponse> {
    return this.useMock ? this.mock.login(body) : this.http.post<AuthResponse>(`${this.base}/auth/login`, body);
  }

  me(): Observable<User> {
    return this.useMock ? this.mock.me(this.userId) : this.http.get<User>(`${this.base}/auth/me`);
  }

  updateProfile(patch: ProfilePatch): Observable<User> {
    return this.useMock
      ? this.mock.updateProfile(this.userId, patch)
      : this.http.patch<User>(`${this.base}/auth/me`, patch);
  }

  listUsers(): Observable<User[]> {
    return this.useMock ? this.mock.listUsers(this.userId) : this.http.get<User[]>(`${this.base}/admin/users`);
  }

  createUser(body: { email: string; password: string; displayName: string; isAdmin: boolean }): Observable<User> {
    return this.useMock
      ? this.mock.createUser(this.userId, body)
      : this.http.post<User>(`${this.base}/admin/users`, body);
  }

  updateUser(userId: string, patch: AdminUserPatch): Observable<User> {
    return this.useMock
      ? this.mock.updateUser(this.userId, userId, patch)
      : this.http.patch<User>(`${this.base}/admin/users/${userId}`, patch);
  }

  deleteUser(userId: string): Observable<void> {
    return this.useMock ? this.mock.deleteUser(this.userId, userId) : this.http.delete<void>(`${this.base}/admin/users/${userId}`);
  }

  listSpaces(): Observable<Space[]> {
    return this.useMock ? this.mock.listSpaces(this.userId) : this.http.get<Space[]>(`${this.base}/spaces`);
  }

  createSpace(body: CreateSpaceRequest): Observable<Space> {
    return this.useMock
      ? this.mock.createSpace(this.userId, body)
      : this.http.post<Space>(`${this.base}/spaces`, body);
  }

  getSpace(spaceId: string): Observable<Space> {
    return this.useMock ? this.mock.getSpace(spaceId, this.userId) : this.http.get<Space>(`${this.base}/spaces/${spaceId}`);
  }

  deleteSpace(spaceId: string): Observable<void> {
    return this.useMock ? this.mock.deleteSpace(spaceId, this.userId) : this.http.delete<void>(`${this.base}/spaces/${spaceId}`);
  }

  listMembers(spaceId: string): Observable<SpaceMember[]> {
    return this.useMock
      ? this.mock.listMembers(spaceId, this.userId)
      : this.http.get<SpaceMember[]>(`${this.base}/spaces/${spaceId}/members`);
  }

  addMember(spaceId: string, email: string, canView: boolean, canManage: boolean, note: string): Observable<SpaceMember> {
    return this.useMock
      ? this.mock.addMember(spaceId, this.userId, email, canView, canManage, note)
      : this.http.post<SpaceMember>(`${this.base}/spaces/${spaceId}/members`, { email, canView, canManage, note });
  }

  updateMember(spaceId: string, memberId: string, canView: boolean, canManage: boolean, note: string): Observable<SpaceMember> {
    return this.useMock
      ? this.mock.updateMember(spaceId, memberId, this.userId, canView, canManage, note)
      : this.http.patch<SpaceMember>(`${this.base}/spaces/${spaceId}/members/${memberId}`, { canView, canManage, note });
  }

  removeMember(spaceId: string, memberId: string): Observable<void> {
    return this.useMock
      ? this.mock.removeMember(spaceId, memberId, this.userId)
      : this.http.delete<void>(`${this.base}/spaces/${spaceId}/members/${memberId}`);
  }

  listCategories(spaceId: string): Observable<Category[]> {
    return this.useMock
      ? this.mock.listCategories(spaceId, this.userId)
      : this.http.get<Category[]>(`${this.base}/spaces/${spaceId}/categories`);
  }

  createCategory(spaceId: string, name: string): Observable<Category> {
    return this.useMock
      ? this.mock.createCategory(spaceId, this.userId, name)
      : this.http.post<Category>(`${this.base}/spaces/${spaceId}/categories`, { name });
  }

  renameCategory(categoryId: string, name: string): Observable<Category> {
    return this.useMock
      ? this.mock.renameCategory(categoryId, this.userId, name)
      : this.http.patch<Category>(`${this.base}/categories/${categoryId}`, { name });
  }

  deleteCategory(categoryId: string): Observable<void> {
    return this.useMock ? this.mock.deleteCategory(categoryId, this.userId) : this.http.delete<void>(`${this.base}/categories/${categoryId}`);
  }

  listIngredients(spaceId: string): Observable<IngredientItem[]> {
    return this.useMock
      ? this.mock.listIngredients(spaceId, this.userId)
      : this.http.get<IngredientItem[]>(`${this.base}/spaces/${spaceId}/ingredients`);
  }

  createIngredient(spaceId: string, name: string, kind: IngredientKind, defaultUnit: string): Observable<IngredientItem> {
    return this.useMock
      ? this.mock.createIngredient(spaceId, this.userId, name, kind, defaultUnit)
      : this.http.post<IngredientItem>(`${this.base}/spaces/${spaceId}/ingredients`, { name, kind, defaultUnit });
  }

  updateIngredient(id: string, patch: Partial<IngredientItem>): Observable<IngredientItem> {
    return this.useMock
      ? this.mock.updateIngredient(id, this.userId, patch)
      : this.http.patch<IngredientItem>(`${this.base}/ingredients/${id}`, patch);
  }

  deleteIngredient(id: string): Observable<void> {
    return this.useMock ? this.mock.deleteIngredient(id, this.userId) : this.http.delete<void>(`${this.base}/ingredients/${id}`);
  }

  listDishes(spaceId: string): Observable<Dish[]> {
    return this.useMock ? this.mock.listDishes(spaceId, this.userId) : this.http.get<Dish[]>(`${this.base}/spaces/${spaceId}/dishes`);
  }

  createDish(spaceId: string, body: Partial<Dish>): Observable<Dish> {
    return this.useMock ? this.mock.createDish(spaceId, this.userId, body) : this.http.post<Dish>(`${this.base}/spaces/${spaceId}/dishes`, body);
  }

  updateDish(dishId: string, body: Partial<Dish>): Observable<Dish> {
    return this.useMock ? this.mock.updateDish(dishId, this.userId, body) : this.http.patch<Dish>(`${this.base}/dishes/${dishId}`, body);
  }

  deleteDish(dishId: string): Observable<void> {
    return this.useMock ? this.mock.deleteDish(dishId, this.userId) : this.http.delete<void>(`${this.base}/dishes/${dishId}`);
  }

  listRecipes(spaceId: string): Observable<Recipe[]> {
    return this.useMock ? this.mock.listRecipes(spaceId, this.userId) : this.http.get<Recipe[]>(`${this.base}/spaces/${spaceId}/recipes`);
  }

  createRecipe(spaceId: string, body: Partial<Recipe>): Observable<Recipe> {
    return this.useMock ? this.mock.createRecipe(spaceId, this.userId, body) : this.http.post<Recipe>(`${this.base}/spaces/${spaceId}/recipes`, body);
  }

  updateRecipe(recipeId: string, body: Partial<Recipe>): Observable<Recipe> {
    return this.useMock ? this.mock.updateRecipe(recipeId, this.userId, body) : this.http.patch<Recipe>(`${this.base}/recipes/${recipeId}`, body);
  }

  deleteRecipe(recipeId: string): Observable<void> {
    return this.useMock ? this.mock.deleteRecipe(recipeId, this.userId) : this.http.delete<void>(`${this.base}/recipes/${recipeId}`);
  }

  listVotes(spaceId: string): Observable<Vote[]> {
    return this.useMock ? this.mock.listVotes(spaceId, this.userId) : this.http.get<Vote[]>(`${this.base}/spaces/${spaceId}/votes`);
  }

  activeVote(spaceId: string): Observable<Vote | null> {
    return this.useMock
      ? this.mock.activeVote(spaceId, this.userId)
      : this.http.get<Vote | null>(`${this.base}/spaces/${spaceId}/votes/active`);
  }

  createVote(spaceId: string, body: CreateVoteRequest): Observable<Vote> {
    return this.useMock ? this.mock.createVote(spaceId, this.userId, body) : this.http.post<Vote>(`${this.base}/spaces/${spaceId}/votes`, body);
  }

  submitVoteResult(voteId: string, body: VoteSubmitRequest): Observable<Vote> {
    return this.useMock
      ? this.mock.submitVoteResult(voteId, this.userId, body)
      : this.http.post<Vote>(`${this.base}/votes/${voteId}/results`, body);
  }

  closeVote(voteId: string): Observable<Vote> {
    return this.useMock ? this.mock.closeVote(voteId, this.userId) : this.http.post<Vote>(`${this.base}/votes/${voteId}/close`, {});
  }

  getVotePublic(token: string, userId?: string): Observable<PublicVote> {
    const query = userId ? `?userId=${encodeURIComponent(userId)}` : '';
    return this.useMock
      ? this.mock.getVotePublic(token, userId)
      : this.http.get<PublicVote>(`${this.base}/votes/public/${token}${query}`);
  }

  submitPublicVoteResult(token: string, body: VoteSubmitRequest): Observable<PublicVote> {
    return this.useMock
      ? this.mock.submitPublicVoteResult(token, body)
      : this.http.post<PublicVote>(`${this.base}/votes/public/${token}/results`, body);
  }

  listHistory(spaceId: string): Observable<HistoryEntry[]> {
    return this.useMock ? this.mock.listHistory(spaceId, this.userId) : this.http.get<HistoryEntry[]>(`${this.base}/spaces/${spaceId}/history`);
  }

  recordWheelPick(spaceId: string, dishId: string): Observable<HistoryEntry> {
    return this.useMock
      ? this.mock.recordWheelPick(spaceId, this.userId, dishId)
      : this.http.post<HistoryEntry>(`${this.base}/spaces/${spaceId}/history/wheel`, { dishId });
  }
}

export function apiError(err: unknown): string {
  const e = err as { error?: { message?: string }; message?: string };
  return e?.error?.message ?? e?.message ?? '操作失败，请稍后重试';
}
