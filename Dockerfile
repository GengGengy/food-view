# 阶段一：按生产配置编译 Angular（生产环境会走 /api 相对路径）
ARG NODE_IMAGE=node:24-alpine
FROM ${NODE_IMAGE} AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build -- --configuration=production

# 阶段二：只托管静态文件的 Nginx（不挂证书、不监听 443，HTTPS 由独立网关处理）
ARG NGINX_IMAGE=nginx:stable-alpine
FROM ${NGINX_IMAGE}

RUN rm -rf /usr/share/nginx/html/*

# Angular 17+ 输出在 /browser 子目录
COPY --from=build /app/dist/food-view/browser /usr/share/nginx/html

COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
