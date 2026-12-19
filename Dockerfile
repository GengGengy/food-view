# 阶段一：编译 Angular
FROM node:24-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build -- --configuration=production

# 阶段二：Nginx 托管
FROM nginx:stable-alpine

RUN rm -rf /usr/share/nginx/html/*

# 注意：Angular 17+ 需要 /browser 子目录
COPY --from=build /app/dist/food-view/browser /usr/share/nginx/html

COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
