/**
 * 后端对接开关：
 * - useMock = true 时使用浏览器 localStorage 模拟后端，无需启动服务即可体验完整流程；
 * - 后端就绪后改为 false，并填写 apiBaseUrl / frontendBaseUrl。
 *   frontendBaseUrl 用于生成邮件中的投票链接，后端发信时应拼接：
 *   `${frontendBaseUrl}/spaces/${vote.spaceId}/votes/${vote.id}`（路径参数，需登录，无 token）
 */
export const environment = {
  useMock: true,
  apiBaseUrl: 'http://localhost:5000/api',
  frontendBaseUrl: 'http://localhost:4200',
};
