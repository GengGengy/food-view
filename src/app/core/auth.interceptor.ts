import { HttpContextToken, HttpInterceptorFn } from '@angular/common/http';
import { Injector, inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth.service';

/** 标记该请求已经因 401 重试过，避免死循环 */
const RETRIED = new HttpContextToken<boolean>(() => false);

/** 这些认证接口不参与 401 自动刷新（避免刷新失败无限递归）；其中 refresh/logout 仍需携带当前令牌 */
const NO_REFRESH_ENDPOINTS = ['/auth/refresh', '/auth/logout'];
const PUBLIC_AUTH_ENDPOINTS = ['/auth/login', '/auth/register', '/auth/send_register_verificationCode'];

/**
 * 统一注入 access token；业务接口返回 401 时：
 * 1. 调用 /auth/refresh（携带当前令牌与 refresh_token）换取新 access token（并发 401 只触发一次刷新）；
 * 2. 刷新成功 → 用新 token 重试原请求；
 * 3. 刷新失败（refresh token 失效/无权限）→ 清空会话并跳转登录页。
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const injector = inject(Injector);
  const token = localStorage.getItem('fv_token');
  const isPublicAuth = PUBLIC_AUTH_ENDPOINTS.some((path) => req.url.includes(path));
  const canAttach = !!token && !isPublicAuth;
  const request = canAttach ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;

  return next(request).pipe(
    catchError((error: { status?: number }) => {
      const isNoRefresh = NO_REFRESH_ENDPOINTS.some((path) => req.url.includes(path));
      if (error?.status !== 401 || isNoRefresh || isPublicAuth || req.context.get(RETRIED)) {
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
