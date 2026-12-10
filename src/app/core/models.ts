// 前后端共享的数据模型定义。后端返回结构请与此处保持一致。
export type Role = 'OWNER' | 'MEMBER';
export type VoteSource = 'SELECT' | 'WHEEL';
export type IngredientKind = 'FOOD' | 'SEASONING';

export interface User {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  isAdmin: boolean;
}

export interface AuthResponse {
  token: string;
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
}

export interface CreateSpaceRequest {
  name: string;
  description: string;
  /** 可选：从该空间复制分类、食材库、菜谱、菜品和成员 */
  copyFromSpaceId?: string;
}

export interface AdminUserPatch {
  email?: string;
  displayName?: string;
  password?: string;
  isAdmin?: boolean;
}

export interface Space {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  createdAt: string;
  myRole: Role;
  canView: boolean;
  canManage: boolean;
  memberCount: number;
  /** 管理员以超级权限查看此空间时为 true */
  isAdminView: boolean;
}

export interface SpaceMember {
  id: string;
  spaceId: string;
  userId: string;
  email: string;
  displayName: string;
  role: Role;
  canView: boolean;
  canManage: boolean;
  /** 空间内对该成员的备注 */
  note: string;
  createdAt: string;
}

export interface Category {
  id: string;
  spaceId: string;
  name: string;
  sortOrder: number;
}

/** 基础食品或调料，由空间创建者/有配置权限的人维护 */
export interface IngredientItem {
  id: string;
  spaceId: string;
  name: string;
  kind: IngredientKind;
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
  unit: string;
}

/** 菜谱由基础食品/调料 + 数量单位组成；一个菜品可绑定多个菜谱 */
export interface Recipe {
  id: string;
  spaceId: string;
  title: string;
  /** 说明：口味、适合的场景等 */
  description: string;
  items: RecipeItem[];
  steps: string;
  minutes: number;
  servings: number;
  createdBy: string;
  createdAt: string;
}

export interface Dish {
  id: string;
  spaceId: string;
  /** 菜品必须归属于一个分类 */
  categoryId: string;
  name: string;
  description: string;
  imageUrl: string;
  tags: string[];
  /** 可绑定多个菜谱，菜谱可选项，也可为空 */
  recipeIds: string[];
  createdBy: string;
  createdAt: string;
}

export interface VoteResult {
  id: string;
  voteId: string;
  /** 实名：提交结果的账号 id，邮件链接场景也必填 */
  userId: string;
  email: string;
  dishId: string;
  dishName: string;
  source: VoteSource;
  /** 投票时选中的菜谱，可为空 */
  recipeId?: string;
  recipeName?: string;
  /** 投票备注 */
  note?: string;
  createdAt: string;
}

export interface Vote {
  id: string;
  spaceId: string;
  title: string;
  voteDate: string;
  deadline: string;
  createdBy: string;
  createdAt: string;
  status: 'OPEN' | 'CLOSED';
  /** 圈定的菜品分类范围 */
  categoryIds: string[];
  dishIds: string[];
  /** 得票最高的前 N 道菜为今日菜品 */
  topN: number;
  /** 发起人填写的投票备注 */
  note: string;
  /** 被邀请参与的成员 userId 列表（实名白名单，空表示全部成员） */
  memberIds: string[];
  /** 当前得票前 N 的菜品 id，后端随结果实时更新 */
  winners: string[];
  inviteToken: string;
  results: VoteResult[];
}

/** 通过邮件链接访问时返回的脱敏投票信息 */
export interface PublicVote {
  id: string;
  title: string;
  note: string;
  voteDate: string;
  deadline: string;
  status: 'OPEN' | 'CLOSED';
  options: Array<{
    id: string;
    name: string;
    recipes: Array<{ id: string; title: string; description: string }>;
  }>;
  /** 可参与投票的空间成员（实名身份，禁止匿名） */
  members: Array<{ id: string; email: string; displayName: string }>;
  resultCount: number;
  myChoice?: VoteResult;
}

export interface CreateVoteRequest {
  title: string;
  note: string;
  voteDate: string;
  /** 必填：结束时间（datetime-local 值或 ISO 字符串） */
  deadline: string;
  categoryIds: string[];
  dishIds: string[];
  topN: number;
  /** 被邀请参与的成员 userId；非空时只有这些成员能提交 */
  memberIds: string[];
}

/** 提交投票结果；邮件链接场景 userId 必填，登录场景由后端从 JWT 获取 */
export interface VoteSubmitRequest {
  dishId: string;
  source: VoteSource;
  recipeId?: string;
  note?: string;
  userId?: string;
}

/** 历史记录：每日投票入选菜 + 转盘随机到的菜 */
export interface HistoryEntry {
  id: string;
  spaceId: string;
  date: string;
  source: 'VOTE' | 'WHEEL';
  dishId: string;
  dishName: string;
  voteId?: string;
  createdAt: string;
}
