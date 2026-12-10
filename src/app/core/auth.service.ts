import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, tap } from 'rxjs';
import { ApiService } from './api.service';
import { isTokenExpired } from './jwt.util';
import { AuthResponse, LoginRequest, ProfilePatch, RegisterRequest, User } from './models';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private api = inject(ApiService);
  private router = inject(Router);

  private _token = signal<string | null>(localStorage.getItem('fv_token'));
  private _user = signal<User | null>(this.readUser());

  readonly token = this._token.asReadonly();
  readonly user = this._user.asReadonly();
  readonly isLoggedIn = computed(() => {
    const token = this._token();
    return !!token && !isTokenExpired(token);
  });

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
        localStorage.setItem('fv_user', JSON.stringify(user));
        this._user.set(user);
      }),
    );
  }

  logout(): void {
    localStorage.removeItem('fv_token');
    localStorage.removeItem('fv_user');
    this._token.set(null);
    this._user.set(null);
    void this.router.navigate(['/login']);
  }

  private setSession(res: AuthResponse): void {
    localStorage.setItem('fv_token', res.token);
    localStorage.setItem('fv_user', JSON.stringify(res.user));
    this._token.set(res.token);
    this._user.set(res.user);
  }

  private readUser(): User | null {
    const raw = localStorage.getItem('fv_user');
    if (!raw) return null;
    try {
      return JSON.parse(raw) as User;
    } catch {
      return null;
    }
  }
}
