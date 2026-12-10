import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, finalize, tap, throwError } from 'rxjs';
import { ApiService } from './api.service';
import { isTokenExpired } from './jwt.util';
import { AuthResponse, LoginRequest, ProfilePatch, RegisterRequest, User } from './models';

const TOKEN_KEY = 'fv_token';
const USER_KEY = 'fv_user';
const REFRESH_KEY = 'fv_refresh_token';
const REMEMBER_KEY = 'fv_remember';

export interface RememberedCredential {
  email: string;
  password: string;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private api = inject(ApiService);
  private router = inject(Router);

  private _token = signal<string | null>(localStorage.getItem(TOKEN_KEY));
  private _refreshToken = signal<string | null>(localStorage.getItem(REFRESH_KEY));
  private _user = signal<User | null>(this.readUser());

  /** 刷新请求进行中时复用同一个 Observable，避免并发 401 触发多次刷新 */
  private refreshInFlight: Observable<AuthResponse> | null = null;

  readonly token = this._token.asReadonly();
  readonly user = this._user.asReadonly();

  /**
   * 登录态判断：
   * - access token 未过期 → 已登录；
   * - access token 已过期但存在 refresh token → 仍视为已登录，由守卫/拦截器刷新；
   * - 两者都没有 → 未登录。
   */
  readonly isLoggedIn = computed(() => {
    const token = this._token();
    if (token && !isTokenExpired(token)) return true;
    return !!this._refreshToken();
  });

  hasValidAccessToken(): boolean {
    const token = this._token();
    return !!token && !isTokenExpired(token);
  }

  login(body: LoginRequest): Observable<AuthResponse> {
    return this.api.login(body).pipe(tap((res) => this.setSession(res)));
  }

  sendCode(email: string) {
    return this.api.sendCode(email);
  }

  register(body: RegisterRequest): Observable<AuthResponse> {
    return this.api.register(body).pipe(tap((res) => this.setSession(res)));
  }

  updateProfile(patch: ProfilePatch): Observable<User> {
    return this.api.updateProfile(patch).pipe(
      tap((user) => {
        localStorage.setItem(USER_KEY, JSON.stringify(user));
        this._user.set(user);
      }),
    );
  }

  /**
   * 有可用 access token 返回 true；
   * 过期但有 refresh token 时调用刷新接口，成功返回 true，失败返回 false。
   */
  ensureFreshToken(): Observable<boolean> {
    if (this.hasValidAccessToken()) return new Observable<boolean>((sub) => {
      sub.next(true);
      sub.complete();
    });
    if (!this._refreshToken()) {
      return new Observable<boolean>((sub) => {
        sub.next(false);
        sub.complete();
      });
    }
    return new Observable<boolean>((sub) => {
      this.refresh().subscribe({
        next: () => {
          sub.next(true);
          sub.complete();
        },
        error: () => {
          sub.next(false);
          sub.complete();
        },
      });
    });
  }

  /** 使用 refresh token 换取新的 access token；失败会清空会话 */
  refresh(): Observable<AuthResponse> {
    if (this.refreshInFlight) return this.refreshInFlight;
    const refreshToken = this._refreshToken();
    if (!refreshToken) {
      return throwError(() => ({ status: 401, error: '登录已失效，请重新登录' }));
    }
    this.refreshInFlight = this.api.refreshToken(refreshToken).pipe(
      tap((res) => this.setSession(res)),
      finalize(() => {
        this.refreshInFlight = null;
      }),
      // 刷新失败：说明 refresh token 也已失效，必须重新登录
      tap({
        error: () => this.clearSession(),
      }),
    );
    return this.refreshInFlight;
  }

  logout(): void {
    const refreshToken = this._refreshToken();
    if (refreshToken) {
      // 通知后端删除 Redis 中的 refresh token；失败不影响本地登出
      this.api.logout(refreshToken).subscribe({ error: () => undefined });
    }
    this.clearSession();
    void this.router.navigate(['/login']);
  }

  /** 清空本地会话（拦截器刷新失败时也会调用） */
  clearSession(): void {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(REFRESH_KEY);
    this._token.set(null);
    this._refreshToken.set(null);
    this._user.set(null);
    this.refreshInFlight = null;
  }

  /** 记住密码：按需求存入 localStorage，不做过期处理 */
  readRemembered(): RememberedCredential | null {
    const raw = localStorage.getItem(REMEMBER_KEY);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as RememberedCredential;
      return value?.email && value?.password ? value : null;
    } catch {
      return null;
    }
  }

  saveRemembered(email: string, password: string): void {
    localStorage.setItem(REMEMBER_KEY, JSON.stringify({ email, password }));
  }

  clearRemembered(): void {
    localStorage.removeItem(REMEMBER_KEY);
  }

  private setSession(res: AuthResponse): void {
    localStorage.setItem(TOKEN_KEY, res.token);
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    this._token.set(res.token);
    this._user.set(res.user);
    // 刷新接口可能轮换 refresh token；未返回时保留原值
    if (res.refreshToken) {
      localStorage.setItem(REFRESH_KEY, res.refreshToken);
      this._refreshToken.set(res.refreshToken);
    }
  }

  private readUser(): User | null {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as User;
    } catch {
      return null;
    }
  }
}
