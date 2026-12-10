import { HttpContextToken, HttpInterceptorFn } from '@angular/common/http';
import { Injector, inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth.service';
import { isTokenExpired } from './jwt.util';

/** 标记该请求已经因 401 重试过，避免死循环 */
const RETRIED = new HttpContextToken<boolean>(() => false);

/** 认证相关接口不参与 401 自动刷新（否则刷新失败会无限递归） */
const AUTH_ENDPOINTS = ['/auth/login', '/auth/register', '/auth/send-code', '/auth/refresh', '/auth/logout'];

/**
 * 统一注入 access token；业务接口返回 401 时：
 * 1. 调用 /auth/refresh 换取新 access token（并发 401 只会触发一次刷新）；
 * 2. 刷新成功 → 用新 token 重试原请求；
 * 3. 刷新失败（refresh token 也失效）→ 清空会话并跳转登录页。
 *
 * AuthService 通过 Injector 延迟获取，避免 HttpClient 拦截器与 AuthService 的循环依赖。
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const injector = inject(Injector);
  const isAuthEndpoint = AUTH_ENDPOINTS.some((path) => req.url.includes(path));
  const token = localStorage.getItem('fv_token');
  const attach = !!token && !isTokenExpired(token) && req.url.includes('/api/');
  const request = attach ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;

  return next(request).pipe(
    catchError((error: { status?: number }) => {
      if (error?.status !== 401 || isAuthEndpoint || req.context.get(RETRIED)) {
        return throwError(() => error);
      }
      const auth = injector.get(AuthService);
      const router = injector.get(Router);
      return auth.refresh().pipe(
        switchMap((res) => {
          const retried = req.clone({
            setHeaders: { Authorization: `Bearer ${res.token}` },
            context: req.context.set(RETRIED, true),
          });
          return next(retried);
        }),
        catchError((refreshError) => {
          auth.clearSession();
          void router.navigate(['/login'], { queryParams: { returnUrl: router.url } });
          return throwError(() => refreshError);
        }),
      );
    }),
  );
};
