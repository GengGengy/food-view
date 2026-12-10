import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { AuthService } from './auth.service';

/**
 * 路由守卫：
 * - 完全未登录 → 去登录页；
 * - access token 过期但有 refresh token → 先静默刷新，成功放行，失败去登录页。
 */
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const loginTree = () => router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });

  if (!auth.isLoggedIn()) return loginTree();
  return auth.ensureFreshToken().pipe(map((ok) => (ok ? true : loginTree())));
};
