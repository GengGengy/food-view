/**
 * 生产环境配置（部署时由 angular.json 的 production 配置替换 environment.ts）
 * - apiBaseUrl：走同源 Nginx 网关的 /api 前缀，由网关转发到后端容器
 * - frontendBaseUrl：动态取当前访问源（兼容 IP 证书或后续域名），用于生成站内/邮件链接
 */
export const environment = {
  apiBaseUrl: '/api',
  frontendBaseUrl: window.location.origin,
};
