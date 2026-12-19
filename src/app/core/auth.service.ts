import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, finalize, tap, throwError } from 'rxjs';
import { ApiService } from './api.service';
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

  /** 登录态判断：前端不保存 token 过期时间，只判断本地是否持有令牌；失效由后端 401 触发刷新/重登 */
  readonly isLoggedIn = computed(() => !!this._token() || !!this._refreshToken());

  hasAccessToken(): boolean {
    return !!this._token();
  }

  login(body: LoginRequest): Observable<AuthResponse> {
    return this.api.login(body).pipe(tap((res) => this.setSession(res)));
  }

  sendCode(email: string): Observable<void> {
    return this.api.sendCode(email);
  }

  /** 注册成功后后端不返回令牌，ApiService 会紧接着调用登录接口并返回 AuthResponse */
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
   * 刷新令牌：前端不保存/不判断过期时间。
   * 业务接口返回 401 时由拦截器调用本方法（请求会带上当前 Authorization 与 refresh token）；
   * 刷新失败（含 401）→ 清空会话并交由拦截器跳转登录页。
   */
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
      tap({
        error: () => this.clearSession(),
      }),
    );
    return this.refreshInFlight;
  }

  logout(): void {
    // 通知后端注销当前会话（后端通过 Authorization 中的令牌识别用户并吊销 refresh token）
    if (this._token()) {
      this.api.logout().subscribe({ error: () => undefined });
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
    // 刷新接口会轮换 refresh token；未返回时保留原值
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
