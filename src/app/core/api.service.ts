import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { decodeJwt } from './jwt.util';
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
  Paged,
  ProfilePatch,
  Recipe,
  RegisterRequest,
  Space,
  SpaceMember,
  Unit,
  UpdateSpaceRequest,
  User,
  UserDirectoryItem,
  Vote,
  VoteSubmitRequest,
  WheelConfig,
} from './models';
import { MockBackend } from './mock-backend';

/**
 * ============================ 后端 API 契约 ============================
 * 基础路径见 environment.apiBaseUrl（默认 http://localhost:5000/api）。
 * 所有 /api 请求（除 public 与 auth 注册登录）需带 Authorization: Bearer <jwt>。
 *
 * 【JWT 载荷】后端签发 access token 必须包含：
 *   sub（用户 id）、email、displayName、isAdmin、iat、exp。
 *   前端仅从 sub 读取当前用户 id；权限仍以后端校验为准。
 *
 * 【令牌与刷新（refresh token 只存 Redis）】
 *   - access token 短期有效（建议 15~30 分钟）；refresh token 长期有效（建议 7 天）；
 *   - 登录/注册/刷新成功返回 {token, refreshToken?, user}；refreshToken 由前端存本地；
 *   - 后端把 refresh token 存 Redis：key 形如 refresh:{token} → user_id，设置 TTL；
 *     刷新时校验存在且未过期，可轮换（删除旧 key 生成新 key）；
 *   - 前端调用业务接口收到 401 时，自动调用 POST /auth/refresh 换新 access token 并重试原请求；
 *   - 刷新接口返回 401 表示 refresh token 失效，前端清空会话并跳转登录页；
 *   - 登出时调用 POST /auth/logout 删除 Redis 中的 refresh token。
 *
 * 【返回格式】所有接口直接返回结果本身（不额外包 result/data）：
 *   - 成功：HTTP 2xx，响应体就是最终结果（对象/数组/分页结构等）；
 *   - 失败：HTTP 4xx/5xx，响应体为纯文本错误信息（string）；若为空，前端按状态码提示。
 *
 * 【权限规则】
 *  - OWNER=创建者；MEMBER 在空间内默认可浏览（canView 恒为 true），canManage=内容配置权限；
 *  - 读取内容需为空间成员；新增/编辑内容需 canManage；
 *  - isAdmin=true 的系统管理员对【所有空间】拥有 canView + canManage；
 *  - 编辑空间名称/描述、删除空间：仅该空间的创建人（OWNER），系统管理员也不能编辑/删除他人空间；
 *  - 恢复废弃空间：仅 OWNER 或 isAdmin；其他成员能看到共享给自己的废弃空间，但只读、不能恢复；
 *  - 不支持彻底删除空间（前端无入口，后端不提供接口）；
 *  - 共享成员：仅 OWNER 或 isAdmin 可增删改权限/备注。
 *
 * 【分页与搜索】所有列表接口统一返回 Paged<T>：
 *   { items, total, page, pageSize, hasMore }；查询参数 page（从 1 开始）、pageSize、search。
 *   后端必须按 search 过滤，禁止前端对全量数据做搜索/过滤。
 *
 * 认证与账号：
 *   POST /auth/send-code {email}                    -> {email}（后端发验证码邮件）
 *   POST /auth/register {email,password,displayName,code} -> {token,refreshToken,user}
 *   POST /auth/login    {email,password}            -> {token,refreshToken,user}
 *   POST /auth/refresh  {refreshToken}              -> {token,refreshToken?,user}（401 表示需重新登录）
 *   POST /auth/logout   {refreshToken}              -> 204（删除 Redis 中的 refresh token）
 *   GET  /auth/me                                   -> User
 *   PATCH /auth/me {displayName?,password?,allowEmail?} -> User（邮箱不可改；allowEmail 控制是否发送邮件）
 *   GET  /admin/users?page&pageSize&search          -> Paged<User>（仅管理员）
 *   POST /admin/users {email,password,displayName,isAdmin} -> User
 *   PATCH /admin/users/:id {email?,displayName?,password?,isAdmin?} -> User
 *   DELETE /admin/users/:id                         -> 204
 *   GET  /users?page&pageSize&search                -> Paged<UserDirectoryItem>（共享成员选择用；非管理员不返回 isAdmin 账号）
 * 单位表（全局可维护）：
 *   GET    /units?page&pageSize&search              -> Paged<Unit>
 *   POST   /units {name,kind:'FOOD'|'SEASONING'|'ALL'} -> Unit
 *   DELETE /units/:id                               -> 204（被食材引用时 409）
 * 空间：
 *   GET    /spaces?page&pageSize&search             -> Paged<Space>（管理员返回全部）
 *   GET    /spaces/trash?page&pageSize&search       -> Paged<Space>（已删除；空间成员均可查看，OWNER/admin 可恢复）
 *   POST   /spaces {name,description,copyFromSpaceId?} -> Space
 *   GET    /spaces/:id                              -> Space
 *   PATCH  /spaces/:id {name?,description?}         -> Space（仅 OWNER）
 *   DELETE /spaces/:id                              -> 204 软删除（仅 OWNER）
 *   POST   /spaces/:id/restore                      -> Space（仅 OWNER/admin）
 *   说明：不提供彻底删除接口。
 *   Space 必须同步返回 myRole/canView/canManage/memberCount/isAdminView/ownerName/ownerEmail/deletedAt。
 * 共享成员：
 *   GET    /spaces/:id/members?page&pageSize&search -> Paged<SpaceMember>
 *   POST   /spaces/:id/members {userId} -> SpaceMember（新增时不可设置权限和备注；默认可浏览、不可配置）
 *   PATCH  /spaces/:id/members/:memberId {canManage,note} -> SpaceMember
 *   DELETE /spaces/:id/members/:memberId            -> 204
 * 分类：
 *   GET /spaces/:id/categories?page&pageSize -> Paged<Category>
 *   POST /spaces/:id/categories {name} -> Category
 *   PATCH /categories/:id {name} -> Category
 *   DELETE /categories/:id -> 204（级联删除分类下菜品/菜谱）
 * 基础食品/调料：
 *   GET    /spaces/:id/ingredients?page&pageSize&search&kind -> Paged<IngredientItem>
 *   POST   /spaces/:id/ingredients {name,kind,unitId} -> IngredientItem
 *   PATCH  /ingredients/:id {name?,kind?,unitId?} -> IngredientItem
 *   DELETE /ingredients/:id -> 204（同时移除菜谱引用）
 * 菜品（菜谱内嵌，一菜多谱）：
 *   GET /spaces/:id/dishes?page&pageSize&search&categoryId -> Paged<Dish>
 *   POST /spaces/:id/dishes {categoryId,name,description,tags,recipes:[RecipeInput]} -> Dish
 *        RecipeInput = {id?,title,note,items:[{itemId,quantity,unitId,unit}],steps,minutes,servings}
 *   PATCH /dishes/:id {…同上} -> Dish（按 recipes[].id 增量更新，未提交的菜谱删除）
 *   DELETE /dishes/:id -> 204（级联删除菜谱）
 *   GET /dishes/:id/recipes -> Recipe[]
 * 转盘（选择持久化在空间上，不是 localStorage）：
 *   GET /spaces/:id/wheel                  -> WheelConfig {spaceId,dishIds,dishes:[{id,name,categoryId}],updatedBy,updatedAt}
 *   PUT /spaces/:id/wheel {dishIds:[...]}  -> WheelConfig（最多 200 道；菜品必须属于该空间；空间成员可配置）
 *        前端每次勾选/移除/全选/清空后都会立即调用本接口写库；快速连续操作时前端串行补发，后端只需整体替换。
 * 投票：
 *   GET  /spaces/:id/votes?page&pageSize&search -> Paged<Vote>
 *   GET  /spaces/:id/votes/active -> Vote | null（最新 OPEN 且未过期）
 *   GET  /votes/:id -> Vote（需登录且为空间成员；站内投票详情页用；过期后仍返回 200，只是不允许再提交）
 *   POST /spaces/:id/votes {title,note,voteDate,deadline,categoryIds,dishIds,topN,memberIds} -> Vote
 *        deadline 必填且晚于当前时间；同一天允许多张；memberIds 必须是空间成员；
 *        dishIds 为空数组时表示【全选 categoryIds 范围内所有菜品】；categoryIds 为空表示全空间菜品。
 *        topN 必须小于候选菜数（因为每位参与人强制只能选择 topN + 1 道）。
 *        发起后给每位参与成员发送邮件邀请 + 站内消息（用户关闭 allowEmail 时只发站内消息）。
 *   POST /votes/:id/results {choices:[{dishId,recipeId?}],source,note?} -> Vote
 *        【多选自动保存】整体替换当前用户在该投票下的全部选择；
 *        source='SELECT' 时 choices 必须【恰好 topN + 1 道】，否则 400 且不写库；
 *        每次保存后重算 winners 并通知发起人。
 *        仍兼容转盘单菜：{dishId,source:'WHEEL',note?}（不受 topN + 1 限制）。
 *        投票截止/结束后返回 409，但详情链接不会失效（GET 仍可查看结果）。
 *   POST /votes/:id/close -> Vote
 *   邀请链接与站内消息统一指向：/spaces/:spaceId/votes/:voteId（路径参数，无 token、无随机字符）。
 *        打开需要登录；后端校验当前 JWT 用户在该投票参与名单（memberIds）内，否则 403。
 * 历史记录：
 *   GET  /spaces/:id/history?page&pageSize&search&source=VOTE|WHEEL -> Paged<HistoryEntry>
 *   POST /spaces/:id/history/wheel {dishId} -> HistoryEntry
 *        转盘落点由【前端计算】，点击转盘后立即调用本接口保存记录（后端从 JWT 取操作人，
 *        校验 dishId 属于该空间；有进行中投票时前端随后调用 /votes/:id/results 提交结果）。
 * 消息：
 *   GET  /messages?page&pageSize&search -> Paged<AppMessage>（全局 + 所在空间 + 本人）
 *   GET  /messages/unread-count -> { count }
 *   POST /messages {scope:'GLOBAL'|'SPACE'|'USER',spaceId?,userIds?,title,body,link?} -> AppMessage[]（仅管理员）
 *   POST /messages/:id/read -> 204
 *   POST /messages/read-all -> 204
 *
 * 【邮件职责在后端】创建投票给参与成员发邀请；成员提交结果时给发起人发结果通知：
 *   邀请与结果：${frontendBaseUrl}/spaces/${vote.spaceId}/votes/${vote.id}（需登录，路径参数）
 *   站内消息的 link 同样指向该地址，点击卡片直接进入投票详情并可投票。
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

  private params(query: object): HttpParams {
    let params = new HttpParams();
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    });
    return params;
  }

  // ---------------- 认证 ----------------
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

  /** 用 refresh token 换取新的 access token（refresh token 只存后端 Redis） */
  refreshToken(refreshToken: string): Observable<AuthResponse> {
    return this.useMock
      ? this.mock.refreshToken(refreshToken)
      : this.http.post<AuthResponse>(`${this.base}/auth/refresh`, { refreshToken });
  }

  /** 登出：让后端删除 Redis 中的 refresh token */
  logout(refreshToken: string): Observable<void> {
    return this.useMock
      ? this.mock.logout(refreshToken)
      : this.http.post<void>(`${this.base}/auth/logout`, { refreshToken });
  }

  me(): Observable<User> {
    return this.useMock ? this.mock.me(this.userId) : this.http.get<User>(`${this.base}/auth/me`);
  }

  updateProfile(patch: ProfilePatch): Observable<User> {
    return this.useMock
      ? this.mock.updateProfile(this.userId, patch)
      : this.http.patch<User>(`${this.base}/auth/me`, patch);
  }

  // ---------------- 用户 / 目录 / 单位 ----------------
  listUsers(query: PageQuery = {}): Observable<Paged<User>> {
    return this.useMock
      ? this.mock.listUsers(this.userId, query)
      : this.http.get<Paged<User>>(`${this.base}/admin/users`, { params: this.params(query) });
  }

  listDirectory(query: PageQuery = {}): Observable<Paged<UserDirectoryItem>> {
    return this.useMock
      ? this.mock.listDirectory(this.userId, query)
      : this.http.get<Paged<UserDirectoryItem>>(`${this.base}/users`, { params: this.params(query) });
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
    return this.useMock
      ? this.mock.deleteUser(this.userId, userId)
      : this.http.delete<void>(`${this.base}/admin/users/${userId}`);
  }

  listUnits(query: PageQuery = {}): Observable<Paged<Unit>> {
    return this.useMock
      ? this.mock.listUnits(query)
      : this.http.get<Paged<Unit>>(`${this.base}/units`, { params: this.params(query) });
  }

  createUnit(name: string, kind: IngredientKind | 'ALL'): Observable<Unit> {
    return this.useMock
      ? this.mock.createUnit(this.userId, name, kind)
      : this.http.post<Unit>(`${this.base}/units`, { name, kind });
  }

  deleteUnit(unitId: string): Observable<void> {
    return this.useMock
      ? this.mock.deleteUnit(this.userId, unitId)
      : this.http.delete<void>(`${this.base}/units/${unitId}`);
  }

  // ---------------- 空间 ----------------
  listSpaces(query: PageQuery = {}): Observable<Paged<Space>> {
    return this.useMock
      ? this.mock.listSpaces(this.userId, query)
      : this.http.get<Paged<Space>>(`${this.base}/spaces`, { params: this.params(query) });
  }

  listTrash(query: PageQuery = {}): Observable<Paged<Space>> {
    return this.useMock
      ? this.mock.listTrash(this.userId, query)
      : this.http.get<Paged<Space>>(`${this.base}/spaces/trash`, { params: this.params(query) });
  }

  createSpace(body: CreateSpaceRequest): Observable<Space> {
    return this.useMock
      ? this.mock.createSpace(this.userId, body)
      : this.http.post<Space>(`${this.base}/spaces`, body);
  }

  getSpace(spaceId: string): Observable<Space> {
    return this.useMock
      ? this.mock.getSpace(spaceId, this.userId)
      : this.http.get<Space>(`${this.base}/spaces/${spaceId}`);
  }

  updateSpace(spaceId: string, patch: UpdateSpaceRequest): Observable<Space> {
    return this.useMock
      ? this.mock.updateSpace(spaceId, this.userId, patch)
      : this.http.patch<Space>(`${this.base}/spaces/${spaceId}`, patch);
  }

  deleteSpace(spaceId: string): Observable<void> {
    return this.useMock
      ? this.mock.deleteSpace(spaceId, this.userId)
      : this.http.delete<void>(`${this.base}/spaces/${spaceId}`);
  }

  restoreSpace(spaceId: string): Observable<Space> {
    return this.useMock
      ? this.mock.restoreSpace(spaceId, this.userId)
      : this.http.post<Space>(`${this.base}/spaces/${spaceId}/restore`, {});
  }

  // ---------------- 共享成员 ----------------
  listMembers(spaceId: string, query: PageQuery = {}): Observable<Paged<SpaceMember>> {
    return this.useMock
      ? this.mock.listMembers(spaceId, this.userId, query)
      : this.http.get<Paged<SpaceMember>>(`${this.base}/spaces/${spaceId}/members`, { params: this.params(query) });
  }

  /** 新增成员不允许设置权限和备注；权限/备注在共享成员页单独编辑 */
  addMember(spaceId: string, targetUserId: string): Observable<SpaceMember> {
    return this.useMock
      ? this.mock.addMember(spaceId, this.userId, targetUserId, false)
      : this.http.post<SpaceMember>(`${this.base}/spaces/${spaceId}/members`, { userId: targetUserId });
  }

  updateMember(spaceId: string, memberId: string, canManage: boolean, note: string): Observable<SpaceMember> {
    return this.useMock
      ? this.mock.updateMember(spaceId, memberId, this.userId, canManage, note)
      : this.http.patch<SpaceMember>(`${this.base}/spaces/${spaceId}/members/${memberId}`, { canManage, note });
  }

  removeMember(spaceId: string, memberId: string): Observable<void> {
    return this.useMock
      ? this.mock.removeMember(spaceId, memberId, this.userId)
      : this.http.delete<void>(`${this.base}/spaces/${spaceId}/members/${memberId}`);
  }

  // ---------------- 分类 ----------------
  listCategories(spaceId: string, query: PageQuery = {}): Observable<Paged<Category>> {
    return this.useMock
      ? this.mock.listCategories(spaceId, this.userId, query)
      : this.http.get<Paged<Category>>(`${this.base}/spaces/${spaceId}/categories`, { params: this.params(query) });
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
    return this.useMock
      ? this.mock.deleteCategory(categoryId, this.userId)
      : this.http.delete<void>(`${this.base}/categories/${categoryId}`);
  }

  // ---------------- 食材 ----------------
  listIngredients(
    spaceId: string,
    query: PageQuery & { kind?: IngredientKind } = {},
  ): Observable<Paged<IngredientItem>> {
    return this.useMock
      ? this.mock.listIngredients(spaceId, this.userId, query)
      : this.http.get<Paged<IngredientItem>>(`${this.base}/spaces/${spaceId}/ingredients`, {
          params: this.params(query),
        });
  }

  createIngredient(spaceId: string, name: string, kind: IngredientKind, unitId: string): Observable<IngredientItem> {
    return this.useMock
      ? this.mock.createIngredient(spaceId, this.userId, { name, kind, unitId })
      : this.http.post<IngredientItem>(`${this.base}/spaces/${spaceId}/ingredients`, { name, kind, unitId });
  }

  updateIngredient(id: string, patch: Partial<IngredientItem>): Observable<IngredientItem> {
    return this.useMock
      ? this.mock.updateIngredient(id, this.userId, patch)
      : this.http.patch<IngredientItem>(`${this.base}/ingredients/${id}`, patch);
  }

  deleteIngredient(id: string): Observable<void> {
    return this.useMock
      ? this.mock.deleteIngredient(id, this.userId)
      : this.http.delete<void>(`${this.base}/ingredients/${id}`);
  }

  // ---------------- 菜品 / 菜谱 ----------------
  listDishes(spaceId: string, query: PageQuery & { categoryId?: string } = {}): Observable<Paged<Dish>> {
    return this.useMock
      ? this.mock.listDishes(spaceId, this.userId, query)
      : this.http.get<Paged<Dish>>(`${this.base}/spaces/${spaceId}/dishes`, { params: this.params(query) });
  }

  createDish(spaceId: string, body: DishInput): Observable<Dish> {
    return this.useMock
      ? this.mock.createDish(spaceId, this.userId, body)
      : this.http.post<Dish>(`${this.base}/spaces/${spaceId}/dishes`, body);
  }

  updateDish(dishId: string, body: DishInput): Observable<Dish> {
    return this.useMock
      ? this.mock.updateDish(dishId, this.userId, body)
      : this.http.patch<Dish>(`${this.base}/dishes/${dishId}`, body);
  }

  deleteDish(dishId: string): Observable<void> {
    return this.useMock
      ? this.mock.deleteDish(dishId, this.userId)
      : this.http.delete<void>(`${this.base}/dishes/${dishId}`);
  }

  listRecipesByDish(dishId: string): Observable<Recipe[]> {
    return this.useMock
      ? this.mock.listRecipesByDish(dishId, this.userId)
      : this.http.get<Recipe[]>(`${this.base}/dishes/${dishId}/recipes`);
  }

  // ---------------- 转盘（按空间持久化） ----------------
  getWheelConfig(spaceId: string): Observable<WheelConfig> {
    return this.useMock
      ? this.mock.getWheelConfig(spaceId, this.userId)
      : this.http.get<WheelConfig>(`${this.base}/spaces/${spaceId}/wheel`);
  }

  saveWheelConfig(spaceId: string, dishIds: string[]): Observable<WheelConfig> {
    return this.useMock
      ? this.mock.saveWheelConfig(spaceId, this.userId, dishIds)
      : this.http.put<WheelConfig>(`${this.base}/spaces/${spaceId}/wheel`, { dishIds });
  }

  // ---------------- 投票 ----------------
  listVotes(spaceId: string, query: PageQuery = {}): Observable<Paged<Vote>> {
    return this.useMock
      ? this.mock.listVotes(spaceId, this.userId, query)
      : this.http.get<Paged<Vote>>(`${this.base}/spaces/${spaceId}/votes`, { params: this.params(query) });
  }

  activeVote(spaceId: string): Observable<Vote | null> {
    return this.useMock
      ? this.mock.activeVote(spaceId, this.userId)
      : this.http.get<Vote | null>(`${this.base}/spaces/${spaceId}/votes/active`);
  }

  createVote(spaceId: string, body: CreateVoteRequest): Observable<Vote> {
    return this.useMock
      ? this.mock.createVote(spaceId, this.userId, body)
      : this.http.post<Vote>(`${this.base}/spaces/${spaceId}/votes`, body);
  }

  getVote(voteId: string): Observable<Vote> {
    return this.useMock ? this.mock.getVote(voteId, this.userId) : this.http.get<Vote>(`${this.base}/votes/${voteId}`);
  }

  submitVoteResult(voteId: string, body: VoteSubmitRequest): Observable<Vote> {
    return this.useMock
      ? this.mock.submitVoteResult(voteId, this.userId, body)
      : this.http.post<Vote>(`${this.base}/votes/${voteId}/results`, body);
  }

  closeVote(voteId: string): Observable<Vote> {
    return this.useMock
      ? this.mock.closeVote(voteId, this.userId)
      : this.http.post<Vote>(`${this.base}/votes/${voteId}/close`, {});
  }

  // ---------------- 历史 ----------------
  listHistory(
    spaceId: string,
    query: PageQuery & { source?: 'VOTE' | 'WHEEL' } = {},
  ): Observable<Paged<HistoryEntry>> {
    return this.useMock
      ? this.mock.listHistory(spaceId, this.userId, query)
      : this.http.get<Paged<HistoryEntry>>(`${this.base}/spaces/${spaceId}/history`, { params: this.params(query) });
  }

  recordWheelPick(spaceId: string, dishId: string): Observable<HistoryEntry> {
    return this.useMock
      ? this.mock.recordWheelPick(spaceId, this.userId, dishId)
      : this.http.post<HistoryEntry>(`${this.base}/spaces/${spaceId}/history/wheel`, { dishId });
  }

  // ---------------- 消息 ----------------
  listMessages(query: PageQuery = {}): Observable<Paged<AppMessage>> {
    return this.useMock
      ? this.mock.listMessages(this.userId, query)
      : this.http.get<Paged<AppMessage>>(`${this.base}/messages`, { params: this.params(query) });
  }

  unreadCount(): Observable<number> {
    return this.useMock
      ? this.mock.unreadCount(this.userId)
      : new Observable<number>((observer) => {
          this.http.get<{ count: number }>(`${this.base}/messages/unread-count`).subscribe({
            next: (res) => {
              observer.next(res.count);
              observer.complete();
            },
            error: (err) => observer.error(err),
          });
        });
  }

  createMessage(body: CreateMessageRequest): Observable<AppMessage[]> {
    return this.useMock
      ? this.mock.createMessage(this.userId, body)
      : this.http.post<AppMessage[]>(`${this.base}/messages`, body);
  }

  markMessageRead(messageId: string): Observable<void> {
    return this.useMock
      ? this.mock.markMessageRead(this.userId, messageId)
      : this.http.post<void>(`${this.base}/messages/${messageId}/read`, {});
  }

  markAllMessagesRead(): Observable<void> {
    return this.useMock
      ? this.mock.markAllMessagesRead(this.userId)
      : this.http.post<void>(`${this.base}/messages/read-all`, {});
  }
}

/** HTTP 状态码对应的默认提示（响应体为空时使用） */
const STATUS_MESSAGES: Record<number, string> = {
  0: '网络异常，请检查连接后重试',
  400: '请求参数有误',
  401: '登录已失效，请重新登录',
  403: '没有权限执行该操作',
  404: '请求的资源不存在',
  409: '操作冲突，请刷新后重试',
  422: '提交的数据不合法',
  429: '操作过于频繁，请稍后再试',
  500: '服务器开小差了，请稍后重试',
  502: '服务暂时不可用，请稍后重试',
  503: '服务暂时不可用，请稍后重试',
};

/**
 * 统一解析接口错误：后端约定失败时响应体是纯文本错误信息。
 * 1. 响应体为非空字符串 → 直接作为提示；
 * 2. 兼容旧格式 {message} 或 {error:{message}} → 取 message；
 * 3. 响应体为空 → 按 HTTP 状态码提示；
 * 4. 都没有 → 通用兜底。
 */
export function apiError(err: unknown): string {
  const e = err as {
    status?: number;
    error?: unknown;
    message?: string;
  };

  const body = e?.error;
  if (typeof body === 'string' && body.trim()) return body.trim();
  if (body && typeof body === 'object') {
    const obj = body as { message?: unknown; error?: { message?: unknown } };
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error?.message === 'string' && obj.error.message.trim()) return obj.error.message.trim();
  }

  const status = e?.status;
  if (status !== undefined && STATUS_MESSAGES[status]) return STATUS_MESSAGES[status];

  // Angular 的 HttpErrorResponse.message 常为 "Http failure response for ..."，不作为用户提示
  if (typeof e?.message === 'string' && e.message.trim() && !e.message.startsWith('Http failure')) {
    return e.message.trim();
  }
  return '操作失败，请稍后重试';
}
