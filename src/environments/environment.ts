/**
 * 后端对接配置：
 * - apiBaseUrl：food.Api 启动地址（launchSettings 的 http profile：http://localhost:5211），接口统一 /api 前缀
 * - frontendBaseUrl：用于生成邮件/站内消息中的投票邀请链接
 *   `${frontendBaseUrl}/spaces/${vote.spaceId}/votes/${vote.id}`（路径参数，需登录，无 token）
 */
export const environment = {
  apiBaseUrl: 'https://localhost:7095/api',
  frontendBaseUrl: 'http://localhost:4200',
};
