import { HttpInterceptorFn } from '@angular/common/http';
import { catchError, throwError } from 'rxjs';
import { isTokenExpired } from './jwt.util';

/** 直接从 localStorage 读取 token，避免与 AuthService 形成依赖环 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const token = localStorage.getItem('fv_token');
  const valid = token && !isTokenExpired(token);
  const request =
    valid && req.url.includes('/api/')
      ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })
      : req;

  return next(request).pipe(
    catchError((error: { status?: number }) => {
      if (error?.status === 401) {
        localStorage.removeItem('fv_token');
        localStorage.removeItem('fv_user');
      }
      return throwError(() => error);
    }),
  );
};
