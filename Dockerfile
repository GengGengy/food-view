# 阶段一：按生产配置编译 Angular（生产环境会走 /api 相对路径）
ARG NODE_IMAGE=node:24-alpine
FROM ${NODE_IMAGE} AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build -- --configuration=production

# 阶段二：Node 静态文件服务（不使用 Nginx，HTTPS 与反向代理由独立网关处理）
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000

# Angular 17+ 输出在 /browser 子目录
COPY --from=build --chown=node:node /app/dist/food-view/browser ./dist
COPY --chown=node:node server.mjs ./server.mjs

USER node
EXPOSE 3000
CMD ["node", "server.mjs"]
