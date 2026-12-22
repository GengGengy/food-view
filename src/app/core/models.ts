// 前后端共享的数据模型定义。后端返回结构统一在 ApiService 中映射为以下 camelCase 模型。
export type Role = 'OWNER' | 'MEMBER';
export type VoteSource = 'SELECT' | 'WHEEL';
export type IngredientKind = 'FOOD' | 'SEASONING';

/** 通用分页结构（规划中的列表接口使用；当前已实现的空间/用户列表使用 CursorPage） */
export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

/** 列表查询参数：page 从 1 开始；search 走后端过滤 */
export interface PageQuery {
  page?: number;
  pageSize?: number;
  search?: string;
}

/** 游标分页查询：food-server 当前已实现的列表接口（空间、用户）均使用该方式 */
export interface CursorQuery {
  pageSize?: number;
  search?: string;
  cursor?: string;
}

/** 游标分页响应（由后端 { data, cursor } 映射而来） */
export interface CursorPage<T> {
  items: T[];
  cursor: string;
  hasMore: boolean;
}

export interface User {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  isAdmin: boolean;
  /** 是否允许接收邮件通知（关闭后仍会收到站内消息） */
  allowEmail: boolean;
  deletedAt?: string | null;
}

/** 全局用户目录条目（用于共享成员选择，仅暴露名称/邮箱） */
export interface UserDirectoryItem {
  id: string;
  email: string;
  displayName: string;
  isAdmin: boolean;
}

export interface AuthResponse {
  /** 访问令牌（放在 Authorization: Bearer 中使用） */
  token: string;
  /** 刷新令牌（后端签发并存储在 Redis） */
  refreshToken?: string;
  user: User;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest extends LoginRequest {
  displayName: string;
  /** 邮箱验证码 */
  code: string;
}

/** 个人资料更新：邮箱不可修改 */
export interface ProfilePatch {
  displayName?: string;
  password?: string;
  /** 是否允许发送邮件通知 */
  allowEmail?: boolean;
}

/** 空间转盘配置：选择的菜品持久化在空间上 */
export interface WheelConfig {
  spaceId: string;
  dishIds: string[];
  /** 已选菜品的摘要，便于在任意分类筛选下展示 */
  dishes: Array<{ id: string; name: string; categoryId: string }>;
  updatedBy: string;
  updatedAt: string;
}

export interface CreateSpaceRequest {
  name: string;
  description: string;
}

export interface UpdateSpaceRequest {
  name?: string;
  description?: string;
}

/** 管理员修改用户：后端 ModifyUserModel 仅支持 password / displayName / allowEmail，邮箱与 isAdmin 不可改 */
export interface AdminUserPatch {
  displayName?: string;
  password?: string;
  allowEmail?: boolean;
}

export interface Space {
  id: string;
  name: string;
  description: string;
  /** 创建人信息来自空间接口的 creatorId / creatorName / creatorEmail，与 OWNER 角色（可管理空间）无关 */
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  createdAt: string;
  updatedAt: string;
  /** 编辑/删除权限均由后端返回：我的角色、是否可配置、成员数量 */
  myRole: Role;
  canView: boolean;
  canManage: boolean;
  memberCount: number;
  /** 系统管理员查看他人空间时为 true */
  isAdminView: boolean;
  /** 软删除时间；null/undefined 表示正常空间 */
  deletedAt?: string | null;
}

export interface SpaceMember {
  /** 后端字段 spaceMemberId，ApiService 统一映射为 id 便于页面使用 */
  id: string;
  spaceMemberId: string;
  /** 成员的用户 id，用于与空间 creatorId 比对创建人、过滤已加入用户 */
  userId: string;
  email: string;
  displayName: string;
  role: Role;
  /** 后端由 role === OWNER 推导；设置为 true 会把成员提升为 OWNER */
  canManage: boolean;
  /** 当前登录用户对该成员设置的备注 */
  note: string;
  /** 以下字段后端 SpaceMemberResponse 不返回，保留可选只为兼容未启用的旧页面 */
  spaceId?: string;
  canView?: boolean;
  createdAt?: string;
}

export interface Category {
  id: string;
  spaceId: string;
  name: string;
  sortOrder: number;
}

/** 可维护的单位表（全局）：个、克、勺、茶匙… 供食材/菜谱选择 */
export interface Unit {
  id: string;
  name: string;
  kind: IngredientKind | 'ALL';
  createdAt: string;
}

/** 基础食品或调料 */
export interface IngredientItem {
  id: string;
  spaceId: string;
  name: string;
  kind: IngredientKind;
  /** 默认单位 id（指向单位表） */
  unitId: string;
  /** 冗余单位名称，便于展示 */
  defaultUnit: string;
  createdBy: string;
  createdAt: string;
}

/** 菜谱中的一行食材明细 */
export interface RecipeItem {
  id: string;
  recipeId: string;
  itemId: string;
  itemName: string;
  quantity: number;
  unitId: string;
  unit: string;
}

/** 菜谱：归属于某个菜品（一菜多谱），由食材/调料 + 数量单位组成 */
export interface Recipe {
  id: string;
  spaceId: string;
  dishId: string;
  title: string;
  /** 备注：口味、适合场景等 */
  note: string;
  items: RecipeItem[];
  steps: string;
  minutes: number;
  servings: number;
  createdBy: string;
  createdAt: string;
}

/** 新增/编辑菜品时内嵌提交的菜谱草稿 */
export interface RecipeInput {
  id?: string;
  title: string;
  note: string;
  items: Array<{ itemId: string; quantity: number; unitId: string; unit: string }>;
  steps: string;
  minutes: number;
  servings: number;
}

export interface Dish {
  id: string;
  spaceId: string;
  categoryId: string;
  name: string;
  description: string;
  tags: string[];
  /** 该菜品下的菜谱 id 列表（后端根据 recipe.dishId 汇总返回） */
  recipeIds: string[];
  /** 菜谱标题快照，便于列表展示，避免二次查询 */
  recipeTitles: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** 新增/编辑菜品请求，内嵌一到多个菜谱 */
export interface DishInput {
  categoryId: string;
  name: string;
  description: string;
  tags: string[];
  recipes: RecipeInput[];
}

export interface VoteResult {
  id: string;
  voteId: string;
  userId: string;
  email: string;
  displayName: string;
  dishId: string;
  dishName: string;
  source: VoteSource;
  recipeId?: string;
  recipeName?: string;
  note?: string;
  createdAt: string;
}

export interface Vote {
  id: string;
  spaceId: string;
  title: string;
  note: string;
  voteDate: string;
  deadline: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  status: 'OPEN' | 'CLOSED';
  categoryIds: string[];
  dishIds: string[];
  topN: number;
  memberIds: string[];
  winners: string[];
  results: VoteResult[];
}

export interface CreateVoteRequest {
  title: string;
  note: string;
  voteDate: string;
  deadline: string;
  categoryIds: string[];
  dishIds: string[];
  topN: number;
  memberIds: string[];
}

/** 一次多选投票中的单个选择；菜谱可选 */
export interface VoteChoiceInput {
  dishId: string;
  recipeId?: string;
}

export interface VoteSubmitRequest {
  /** 多选提交：前端自动保存时整体替换当前用户在该投票下的全部选择 */
  choices?: VoteChoiceInput[];
  /** 兼容：仅传菜品 id 列表（不指定菜谱） */
  dishIds?: string[];
  /** 兼容转盘：单菜结果 */
  dishId?: string;
  recipeId?: string;
  source: VoteSource;
  note?: string;
}

export interface HistoryEntry {
  id: string;
  spaceId: string;
  date: string;
  source: 'VOTE' | 'WHEEL';
  dishId: string;
  dishName: string;
  voteId?: string;
  /** 产生该记录的用户（转盘为点击转盘的人，投票为入选结果） */
  createdBy?: string;
  createdAt: string;
}

/** 站内消息：每条消息对应一个接收人，readAt 为空表示未读 */
export interface AppMessage {
  id: string;
  creatorId: string;
  creatorName: string;
  creatorEmail: string;
  title: string;
  body: string;
  /** 跳转链接（站内路径或完整 URL），空字符串表示无链接 */
  link: string;
  /** 链接过期时间；仅配置了有效期的消息返回 */
  linkExpiresAt?: string | null;
  /** 链接是否已过期 */
  linkExpired?: boolean;
  createdAt: string;
  readAt?: string | null;
}

/** 管理员发送消息：allUser / spaceIds / userIds 三种方式互斥 */
export interface SendMessageRequest {
  allUser?: boolean;
  spaceIds?: string[];
  userIds?: string[];
  title: string;
  body?: string;
  link?: string;
  /** 跳转链接有效期（分钟）；包含 link 时必填，1 ~ 43200 */
  linkExpireMinutes?: number;
}

/** 空间邀请详情：邀请链接保存在 Redis，有效期由邀请时前端配置 */
export interface SpaceInvitation {
  token: string;
  /** 规范化后的站内邀请链接路径（/invitations/{token}），后端按该链接 SHA-256 查 Redis */
  link: string;
  spaceId: string;
  spaceName: string;
  spaceDescription: string;
  inviterId: string;
  inviterName: string;
  inviterEmail: string;
  inviteeId: string;
  expiresAt: string;
}

/** 接受或拒绝邀请后的结果 */
export interface SpaceInvitationResult {
  spaceId: string;
  spaceName: string;
  status: 'ACCEPTED' | 'REJECTED';
}
