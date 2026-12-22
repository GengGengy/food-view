import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, switchMap } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  AdminUserPatch,
  AppMessage,
  AuthResponse,
  Category,
  CreateSpaceRequest,
  CreateVoteRequest,
  CursorPage,
  CursorQuery,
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
  SendMessageRequest,
  Space,
  SpaceInvitation,
  SpaceInvitationResult,
  SpaceMember,
  Unit,
  UpdateSpaceRequest,
  User,
  UserDirectoryItem,
  Vote,
  VoteSubmitRequest,
  WheelConfig,
} from './models';

/**
 * ============================ 后端 API 对接说明 ============================
 * 基础路径：environment.apiBaseUrl（默认 http://localhost:5211/api）
 *
 * 【认证（food.Api/AuthController，实际契约）】
 *   POST   /auth/send_register_verificationCode {email} -> 200 空响应（发送注册验证码邮件）
 *   POST   /auth/register {email,password,displayName,verificationCode} -> 200 空响应（注册完需再登录）
 *   POST   /auth/login {email,password} -> {access_token, refresh_token, user}
 *   POST   /auth/refresh {refresh_token}（需带 Authorization: Bearer <当前 access token>）-> 同上
 *   DELETE /auth/logout（需带 Authorization）-> 200 空响应
 *   GET/PATCH /users/me -> UserResponse {userId,email,displayName,isAdmin,allowSendEmail,createdAt,deletedAt}
 *   前端不保存过期时间：业务接口返回 401 时调用 refresh 并用新 token 重试；refresh 仍 401 则清会话去登录页。
 *
 * 【用户目录 / 管理端】
 *   GET    /users?pageSize&search&cursor -> {data: UserDirectoryItemResponse[], cursor}
 *   GET    /admin/users?pageSize&search&cursor -> {data: UserResponse[], cursor}（仅管理员）
 *   POST   /admin/users {email,password,displayName,isAdmin} -> UserResponse（仅管理员）
 *   PATCH  /admin/users/{id} {password?,displayName?,allowEmail?} -> UserResponse（仅管理员）
 *   DELETE /admin/users/{id} -> UserResponse（仅管理员，软删除）
 *   POST   /admin/users/{id}/restore -> UserResponse（仅管理员，恢复已删除账号）
 *
 * 【空间】（游标分页，返回 { data, cursor }）
 *   GET    /spaces?pageSize&search&cursor -> {data: SpaceResponse[], cursor}
 *   GET    /spaces/{spaceId} -> SpaceResponse
 *   POST   /spaces {name,description} -> SpaceResponse（创建者自动成为 OWNER 成员）
 *   PATCH  /spaces/{spaceId} {name?,description?} -> SpaceResponse（仅 OWNER / 管理员）
 *   DELETE /spaces/{spaceId} -> SpaceResponse（软删除）
 *   GET    /spaces/trash?pageSize&search&cursor -> {data: SpaceResponse[], cursor}
 *   POST   /spaces/{spaceId}/restore -> SpaceResponse
 *   SpaceResponse: {spaceId,name,description,creatorId,creatorName,creatorEmail,myRole,canManage,memberCount,createdAt,updateAt,deletedAt}
 *   前端在 ApiService 内统一映射为 Space（id/ownerId/ownerName/ownerEmail/updatedAt/isAdminView）。
 *
 * 【空间成员】
 *   GET    /spaces/{spaceId}/members?pageSize&search&cursor -> {data: SpaceMemberResponse[], cursor}
 *   POST   /spaces/{spaceId}/invitations {userId,expireMinutes} -> SpaceInvitation（仅空间管理者，发送站内邀请）
 *   POST   /invitations/validate {link} -> SpaceInvitation（传入邀请链接，后端 SHA-256 哈希后查 Redis；过期/已失效返回 410）
 *   POST   /invitations/accept {link} -> SpaceInvitationResult（接受后加入空间并通知邀请人）
 *   POST   /invitations/reject {link} -> SpaceInvitationResult（拒绝后链接失效并通知邀请人）
 *   PATCH  /spaces/{spaceId}/members/{memberId}/note {note} -> SpaceMemberResponse（空间成员均可）
 *   PATCH  /spaces/{spaceId}/members/{memberId}/permission {canManage} -> SpaceMemberResponse（仅 OWNER）
 *   DELETE /spaces/{spaceId}/members/{memberId} -> SpaceMemberResponse（仅 OWNER）
 *   SpaceMemberResponse: {spaceMemberId,email,displayName,role,canManage,note}
 *   canManage 由后端按 role===OWNER 计算；传 true 会把成员提升为 OWNER。
 *
 * 【站内消息】
 *   GET    /messages?pageSize&read&cursor -> {data: MessageResponse[], cursor}（当前用户收到的消息）
 *   GET    /messages/unread-count -> number
 *   POST   /messages {allUser?,spaceIds?,userIds?,title,body,link,linkExpireMinutes} -> MessageResponse[]（仅管理员；三种接收方式互斥；含 link 时必须传 linkExpireMinutes）
 *   POST   /messages/read {messageId: string[]} -> MessageResponse[]（仅标记自己的未读消息）
 *   POST   /messages/read-all -> MessageResponse[]
 *   MessageResponse: {messageId,creatorId,creatorName,creatorEmail,title,body,link,linkExpiresAt,linkExpired,createdAt,readAt}
 *
 * 【尚未实现的后端模块（当前页面展示占位提示，以下方法仅保留给后续接入）】
 *   分类、食材、单位、菜品/菜谱、转盘、投票、历史。
 * ======================================================================
 */

interface BackendUser {
  userId: string;
  email: string;
  displayName: string;
  isAdmin: boolean;
  allowSendEmail: boolean;
  createdAt: string;
  deletedAt?: string | null;
}

interface BackendAuthResponse {
  access_token: string;
  refresh_token?: string;
  user: BackendUser;
}

interface BackendSpace {
  spaceId: string;
  name: string;
  description: string;
  creatorId: string;
  creatorName: string;
  creatorEmail: string;
  myRole?: string;
  canManage?: boolean;
  memberCount?: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

interface BackendDirectoryItem {
  userId: string;
  email: string;
  displayName: string;
  createdAt: string;
}

interface BackendSpaceMember {
  spaceMemberId: string;
  userId: string;
  email: string;
  displayName: string;
  role: string;
  canManage: boolean;
  note?: string | null;
}

interface BackendMessage {
  messageId: string;
  creatorId: string;
  creatorName: string;
  creatorEmail: string;
  title: string;
  body: string;
  link?: string | null;
  linkExpiresAt?: string | null;
  linkExpired?: boolean;
  createdAt: string;
  readAt?: string | null;
}

interface BackendSpaceInvitation {
  token: string;
  link?: string;
  spaceId: string;
  spaceName: string;
  spaceDescription?: string | null;
  inviterId: string;
  inviterName: string;
  inviterEmail: string;
  inviteeId: string;
  expiresAt: string;
}

interface BackendSpaceInvitationResult {
  spaceId: string;
  spaceName: string;
  status: string;
}

interface BackendCursorPage<T> {
  data: T[] | null;
  cursor?: string;
}

function mapUser(user: BackendUser): User {
  return {
    id: user.userId,
    email: user.email,
    displayName: user.displayName,
    isAdmin: !!user.isAdmin,
    allowEmail: user.allowSendEmail !== false,
    createdAt: user.createdAt,
    deletedAt: user.deletedAt ?? null,
  };
}

function mapAuth(res: BackendAuthResponse): AuthResponse {
  return {
    token: res.access_token,
    refreshToken: res.refresh_token,
    user: mapUser(res.user),
  };
}

/** 读取本地缓存的当前用户（避免 ApiService 与 AuthService 循环依赖） */
function currentSessionUser(): { id: string; isAdmin: boolean } | null {
  try {
    const raw = localStorage.getItem('fv_user');
    if (!raw) return null;
    const user = JSON.parse(raw) as { id?: string; isAdmin?: boolean };
    return user?.id ? { id: user.id, isAdmin: !!user.isAdmin } : null;
  } catch {
    return null;
  }
}

function mapSpace(space: BackendSpace): Space {
  const me = currentSessionUser();
  const isOwner = space.myRole === 'OWNER';
  return {
    id: space.spaceId,
    name: space.name,
    description: space.description ?? '',
    ownerId: space.creatorId,
    ownerName: space.creatorName ?? '',
    ownerEmail: space.creatorEmail ?? '',
    createdAt: space.createdAt,
    updatedAt: space.updatedAt,
    myRole: isOwner ? 'OWNER' : 'MEMBER',
    canView: true,
    canManage: !!space.canManage || isOwner,
    memberCount: space.memberCount ?? 0,
    isAdminView: !!me?.isAdmin && space.creatorId !== me.id,
    deletedAt: space.deletedAt ?? null,
  };
}

function mapSpaceMember(member: BackendSpaceMember): SpaceMember {
  const role = member.role === 'OWNER' ? 'OWNER' : 'MEMBER';
  return {
    id: member.spaceMemberId,
    spaceMemberId: member.spaceMemberId,
    userId: member.userId,
    email: member.email ?? '',
    displayName: member.displayName ?? '',
    role,
    canManage: member.canManage ?? role === 'OWNER',
    note: member.note ?? '',
  };
}

function mapMessage(message: BackendMessage): AppMessage {
  return {
    id: message.messageId,
    creatorId: message.creatorId,
    creatorName: message.creatorName ?? '',
    creatorEmail: message.creatorEmail ?? '',
    title: message.title ?? '',
    body: message.body ?? '',
    link: message.link ?? '',
    linkExpiresAt: message.linkExpiresAt ?? null,
    linkExpired: !!message.linkExpired,
    createdAt: message.createdAt,
    readAt: message.readAt ?? null,
  };
}

function mapInvitation(invitation: BackendSpaceInvitation): SpaceInvitation {
  return {
    token: invitation.token,
    link: invitation.link || `/invitations/${invitation.token}`,
    spaceId: invitation.spaceId,
    spaceName: invitation.spaceName ?? '',
    spaceDescription: invitation.spaceDescription ?? '',
    inviterId: invitation.inviterId,
    inviterName: invitation.inviterName ?? '',
    inviterEmail: invitation.inviterEmail ?? '',
    inviteeId: invitation.inviteeId,
    expiresAt: invitation.expiresAt,
  };
}

function mapInvitationResult(result: BackendSpaceInvitationResult): SpaceInvitationResult {
  return {
    spaceId: result.spaceId,
    spaceName: result.spaceName ?? '',
    status: result.status === 'REJECTED' ? 'REJECTED' : 'ACCEPTED',
  };
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private base = environment.apiBaseUrl.replace(/\/$/, '');

  private params(query: object): HttpParams {
    let params = new HttpParams();
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    });
    return params;
  }

  /** 游标分页查询：后端返回 { data, cursor }，以 data.length >= pageSize 判断是否可能还有下一页 */
  private cursorPage<B, T>(url: string, query: CursorQuery, mapper: (item: B) => T): Observable<CursorPage<T>> {
    const pageSize = query.pageSize ?? 20;
    const params = this.params({ pageSize, search: query.search, cursor: query.cursor });
    return this.http.get<BackendCursorPage<B>>(url, { params }).pipe(
      map((res) => {
        const raw = res?.data ?? [];
        return {
          items: raw.map(mapper),
          cursor: res?.cursor ?? '',
          hasMore: raw.length >= pageSize,
        };
      }),
    );
  }

  // ---------------- 认证 ----------------
  sendCode(email: string): Observable<void> {
    return this.http.post<void>(`${this.base}/auth/send_register_verificationCode`, { email });
  }

  /** 后端注册接口只负责校验验证码并创建用户；注册成功后自动调用登录拿到令牌 */
  register(body: RegisterRequest): Observable<AuthResponse> {
    const payload = {
      email: body.email,
      password: body.password,
      displayName: body.displayName,
      verificationCode: body.code,
    };
    return this.http.post<void>(`${this.base}/auth/register`, payload).pipe(
      switchMap(() => this.http.post<BackendAuthResponse>(`${this.base}/auth/login`, { email: body.email, password: body.password })),
      map(mapAuth),
    );
  }

  login(body: LoginRequest): Observable<AuthResponse> {
    return this.http
      .post<BackendAuthResponse>(`${this.base}/auth/login`, { email: body.email, password: body.password })
      .pipe(map(mapAuth));
  }

  /** 刷新令牌：后端要求携带当前 access token（Authorization）且体字段为 refresh_token */
  refreshToken(refreshToken: string): Observable<AuthResponse> {
    return this.http
      .post<BackendAuthResponse>(`${this.base}/auth/refresh`, { refresh_token: refreshToken })
      .pipe(map(mapAuth));
  }

  logout(): Observable<void> {
    return this.http.delete<void>(`${this.base}/auth/logout`);
  }

  me(): Observable<User> {
    return this.http.get<BackendUser>(`${this.base}/users/me`).pipe(map(mapUser));
  }

  updateProfile(patch: ProfilePatch): Observable<User> {
    return this.http.patch<BackendUser>(`${this.base}/users/me`, patch).pipe(map(mapUser));
  }

  // ---------------- 用户目录 / 管理端 ----------------
  listUsers(query: CursorQuery = {}): Observable<CursorPage<User>> {
    return this.cursorPage<BackendUser, User>(`${this.base}/admin/users`, query, mapUser);
  }

  listDirectory(query: CursorQuery = {}): Observable<CursorPage<UserDirectoryItem>> {
    return this.cursorPage<BackendDirectoryItem, UserDirectoryItem>(`${this.base}/users`, query, (item) => ({
      id: item.userId,
      email: item.email,
      displayName: item.displayName,
      isAdmin: false,
    }));
  }

  createUser(body: { email: string; password: string; displayName: string; isAdmin: boolean }): Observable<User> {
    return this.http.post<BackendUser>(`${this.base}/admin/users`, body).pipe(map(mapUser));
  }

  updateUser(userId: string, patch: AdminUserPatch): Observable<User> {
    return this.http.patch<BackendUser>(`${this.base}/admin/users/${userId}`, patch).pipe(map(mapUser));
  }

  deleteUser(userId: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/admin/users/${userId}`);
  }

  restoreUser(userId: string): Observable<User> {
    return this.http.post<BackendUser>(`${this.base}/admin/users/${userId}/restore`, {}).pipe(map(mapUser));
  }

  // ---------------- 全局单位表（后端未实现，保留接口） ----------------
  listUnits(query: PageQuery = {}): Observable<Paged<Unit>> {
    return this.http.get<Paged<Unit>>(`${this.base}/units`, { params: this.params(query) });
  }

  createUnit(name: string, kind: IngredientKind | 'ALL'): Observable<Unit> {
    return this.http.post<Unit>(`${this.base}/units`, { name, kind });
  }

  deleteUnit(unitId: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/units/${unitId}`);
  }

  // ---------------- 空间 ----------------
  listSpaces(query: CursorQuery = {}): Observable<CursorPage<Space>> {
    return this.cursorPage<BackendSpace, Space>(`${this.base}/spaces`, query, mapSpace);
  }

  listTrash(query: CursorQuery = {}): Observable<CursorPage<Space>> {
    return this.cursorPage<BackendSpace, Space>(`${this.base}/spaces/trash`, query, mapSpace);
  }

  createSpace(body: CreateSpaceRequest): Observable<Space> {
    return this.http.post<BackendSpace>(`${this.base}/spaces`, body).pipe(map(mapSpace));
  }

  getSpace(spaceId: string): Observable<Space> {
    return this.http.get<BackendSpace>(`${this.base}/spaces/${spaceId}`).pipe(map(mapSpace));
  }

  updateSpace(spaceId: string, patch: UpdateSpaceRequest): Observable<Space> {
    return this.http.patch<BackendSpace>(`${this.base}/spaces/${spaceId}`, patch).pipe(map(mapSpace));
  }

  deleteSpace(spaceId: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/spaces/${spaceId}`);
  }

  restoreSpace(spaceId: string): Observable<Space> {
    return this.http.post<BackendSpace>(`${this.base}/spaces/${spaceId}/restore`, {}).pipe(map(mapSpace));
  }

  // ---------------- 共享成员 ----------------
  listMembers(spaceId: string, query: CursorQuery = {}): Observable<CursorPage<SpaceMember>> {
    return this.cursorPage<BackendSpaceMember, SpaceMember>(
      `${this.base}/spaces/${spaceId}/members`,
      query,
      mapSpaceMember,
    );
  }

  inviteMember(spaceId: string, targetUserId: string, expireMinutes: number): Observable<SpaceInvitation> {
    return this.http
      .post<BackendSpaceInvitation>(`${this.base}/spaces/${spaceId}/invitations`, {
        userId: targetUserId,
        expireMinutes,
      })
      .pipe(map(mapInvitation));
  }

  /** 传入邀请链接，后端归一化并 SHA-256 哈希后查询 Redis 是否存在 */
  validateInvitation(link: string): Observable<SpaceInvitation> {
    return this.http
      .post<BackendSpaceInvitation>(`${this.base}/invitations/validate`, { link })
      .pipe(map(mapInvitation));
  }

  acceptInvitation(link: string): Observable<SpaceInvitationResult> {
    return this.http
      .post<BackendSpaceInvitationResult>(`${this.base}/invitations/accept`, { link })
      .pipe(map(mapInvitationResult));
  }

  rejectInvitation(link: string): Observable<SpaceInvitationResult> {
    return this.http
      .post<BackendSpaceInvitationResult>(`${this.base}/invitations/reject`, { link })
      .pipe(map(mapInvitationResult));
  }

  updateMemberNote(spaceId: string, memberId: string, note: string): Observable<SpaceMember> {
    return this.http
      .patch<BackendSpaceMember>(`${this.base}/spaces/${spaceId}/members/${memberId}/note`, { note })
      .pipe(map(mapSpaceMember));
  }

  updateMemberPermission(spaceId: string, memberId: string, canManage: boolean): Observable<SpaceMember> {
    return this.http
      .patch<BackendSpaceMember>(`${this.base}/spaces/${spaceId}/members/${memberId}/permission`, { canManage })
      .pipe(map(mapSpaceMember));
  }

  removeMember(spaceId: string, memberId: string): Observable<SpaceMember> {
    return this.http
      .delete<BackendSpaceMember>(`${this.base}/spaces/${spaceId}/members/${memberId}`)
      .pipe(map(mapSpaceMember));
  }

  // ---------------- 以下模块后端尚未实现，保留真实 HTTP 调用供后续接入 ----------------
  // 分类
  listCategories(spaceId: string, query: PageQuery = {}): Observable<Paged<Category>> {
    return this.http.get<Paged<Category>>(`${this.base}/spaces/${spaceId}/categories`, { params: this.params(query) });
  }

  createCategory(spaceId: string, name: string): Observable<Category> {
    return this.http.post<Category>(`${this.base}/spaces/${spaceId}/categories`, { name });
  }

  renameCategory(categoryId: string, name: string): Observable<Category> {
    return this.http.patch<Category>(`${this.base}/categories/${categoryId}`, { name });
  }

  deleteCategory(categoryId: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/categories/${categoryId}`);
  }

  // 食材
  listIngredients(
    spaceId: string,
    query: PageQuery & { kind?: IngredientKind } = {},
  ): Observable<Paged<IngredientItem>> {
    return this.http.get<Paged<IngredientItem>>(`${this.base}/spaces/${spaceId}/ingredients`, {
      params: this.params(query),
    });
  }

  createIngredient(spaceId: string, name: string, kind: IngredientKind, unitId: string): Observable<IngredientItem> {
    return this.http.post<IngredientItem>(`${this.base}/spaces/${spaceId}/ingredients`, { name, kind, unitId });
  }

  updateIngredient(id: string, patch: Partial<IngredientItem>): Observable<IngredientItem> {
    return this.http.patch<IngredientItem>(`${this.base}/ingredients/${id}`, patch);
  }

  deleteIngredient(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/ingredients/${id}`);
  }

  // 菜品 / 菜谱
  listDishes(spaceId: string, query: PageQuery & { categoryId?: string } = {}): Observable<Paged<Dish>> {
    return this.http.get<Paged<Dish>>(`${this.base}/spaces/${spaceId}/dishes`, { params: this.params(query) });
  }

  createDish(spaceId: string, body: DishInput): Observable<Dish> {
    return this.http.post<Dish>(`${this.base}/spaces/${spaceId}/dishes`, body);
  }

  updateDish(dishId: string, body: DishInput): Observable<Dish> {
    return this.http.patch<Dish>(`${this.base}/dishes/${dishId}`, body);
  }

  deleteDish(dishId: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/dishes/${dishId}`);
  }

  listRecipesByDish(dishId: string): Observable<Recipe[]> {
    return this.http.get<Recipe[]>(`${this.base}/dishes/${dishId}/recipes`);
  }

  // 转盘
  getWheelConfig(spaceId: string): Observable<WheelConfig> {
    return this.http.get<WheelConfig>(`${this.base}/spaces/${spaceId}/wheel`);
  }

  saveWheelConfig(spaceId: string, dishIds: string[]): Observable<WheelConfig> {
    return this.http.put<WheelConfig>(`${this.base}/spaces/${spaceId}/wheel`, { dishIds });
  }

  // 投票
  listVotes(spaceId: string, query: PageQuery = {}): Observable<Paged<Vote>> {
    return this.http.get<Paged<Vote>>(`${this.base}/spaces/${spaceId}/votes`, { params: this.params(query) });
  }

  activeVote(spaceId: string): Observable<Vote | null> {
    return this.http.get<Vote | null>(`${this.base}/spaces/${spaceId}/votes/active`);
  }

  createVote(spaceId: string, body: CreateVoteRequest): Observable<Vote> {
    return this.http.post<Vote>(`${this.base}/spaces/${spaceId}/votes`, body);
  }

  getVote(voteId: string): Observable<Vote> {
    return this.http.get<Vote>(`${this.base}/votes/${voteId}`);
  }

  submitVoteResult(voteId: string, body: VoteSubmitRequest): Observable<Vote> {
    return this.http.post<Vote>(`${this.base}/votes/${voteId}/results`, body);
  }

  closeVote(voteId: string): Observable<Vote> {
    return this.http.post<Vote>(`${this.base}/votes/${voteId}/close`, {});
  }

  // 历史
  listHistory(spaceId: string, query: PageQuery & { source?: 'VOTE' | 'WHEEL' } = {}): Observable<Paged<HistoryEntry>> {
    return this.http.get<Paged<HistoryEntry>>(`${this.base}/spaces/${spaceId}/history`, { params: this.params(query) });
  }

  recordWheelPick(spaceId: string, dishId: string): Observable<HistoryEntry> {
    return this.http.post<HistoryEntry>(`${this.base}/spaces/${spaceId}/history/wheel`, { dishId });
  }

  // 站内消息
  listMessages(query: CursorQuery & { read?: boolean } = {}): Observable<CursorPage<AppMessage>> {
    const pageSize = query.pageSize ?? 20;
    const params = this.params({
      pageSize,
      read: query.read,
      cursor: query.cursor,
    });
    return this.http.get<BackendCursorPage<BackendMessage>>(`${this.base}/messages`, { params }).pipe(
      map((res) => {
        const raw = res?.data ?? [];
        return {
          items: raw.map(mapMessage),
          cursor: res?.cursor ?? '',
          hasMore: raw.length >= pageSize,
        };
      }),
    );
  }

  getUnreadMessageCount(): Observable<number> {
    return this.http.get<number>(`${this.base}/messages/unread-count`).pipe(map((count) => Number(count) || 0));
  }

  sendMessage(body: SendMessageRequest): Observable<AppMessage[]> {
    return this.http
      .post<BackendMessage[]>(`${this.base}/messages`, body)
      .pipe(map((list) => (list ?? []).map(mapMessage)));
  }

  readMessages(messageIds: string[]): Observable<AppMessage[]> {
    return this.http
      .post<BackendMessage[]>(`${this.base}/messages/read`, { messageId: messageIds })
      .pipe(map((list) => (list ?? []).map(mapMessage)));
  }

  readAllMessages(): Observable<AppMessage[]> {
    return this.http
      .post<BackendMessage[]>(`${this.base}/messages/read-all`, {})
      .pipe(map((list) => (list ?? []).map(mapMessage)));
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
  417: '请求处理失败，请稍后重试',
  422: '提交的数据不合法',
  429: '操作过于频繁，请稍后再试',
  500: '服务器开小差了，请稍后重试',
  502: '服务暂时不可用，请稍后重试',
  503: '服务暂时不可用，请稍后重试',
};

/**
 * 统一解析接口错误：后端失败时响应体为纯文本错误信息。
 * 1. 响应体为非空字符串 → 直接作为提示；
 * 2. 兼容 {message} 或 {error:{message}} → 取 message；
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

  if (typeof e?.message === 'string' && e.message.trim() && !e.message.startsWith('Http failure')) {
    return e.message.trim();
  }
  return '操作失败，请稍后重试';
}
