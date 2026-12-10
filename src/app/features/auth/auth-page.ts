import { Component, OnDestroy, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { environment } from '../../../environments/environment';
import { apiError } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vCode, vEmail, vPassword, vRequired } from '../../core/validation';

@Component({
  selector: 'app-auth-page',
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './auth-page.html',
  styleUrl: './auth-page.scss',
})
export class AuthPage implements OnDestroy {
  private fb = inject(FormBuilder);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private auth = inject(AuthService);
  private toast = inject(ToastService);

  readonly isRegister = this.route.snapshot.data['mode'] === 'register';
  readonly demoMode = environment.useMock;
  readonly busy = signal(false);
  readonly error = signal('');
  readonly fieldErrors = signal<FieldErrors>({});
  readonly sending = signal(false);
  readonly countdown = signal(0);
  readonly devCode = signal('');
  readonly remember = signal(false);
  private timer?: ReturnType<typeof setInterval>;

  readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(6), Validators.maxLength(64)]],
    displayName: [''],
    code: [''],
  });

  constructor() {
    // 记住密码：读取本地存储（无过期）并回填
    const remembered = this.auth.readRemembered();
    if (remembered) {
      this.remember.set(true);
      this.form.patchValue({ email: remembered.email, password: remembered.password });
    }
  }

  /** 字段变化时清掉该字段的错误提示 */
  clearError(field: string): void {
    this.error.set('');
    this.fieldErrors.update((errors) => {
      if (!errors[field]) return errors;
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }

  toggleRemember(checked: boolean): void {
    this.remember.set(checked);
    if (!checked) this.auth.clearRemembered();
  }

  sendCode(): void {
    this.error.set('');
    const email = this.form.controls.email.value;
    const emailError = vEmail(email);
    if (emailError) {
      this.fieldErrors.update((errors) => ({ ...errors, email: emailError }));
      return;
    }
    this.sending.set(true);
    this.auth.sendCode(email.trim()).subscribe({
      next: (res) => {
        this.sending.set(false);
        this.toast.success('验证码已发送，请查收邮件');
        if (res.devCode) this.devCode.set(res.devCode);
        this.startCountdown();
      },
      error: (err) => {
        this.sending.set(false);
        this.error.set(apiError(err));
      },
    });
  }

  submit(): void {
    this.error.set('');
    const { email, password, displayName, code } = this.form.getRawValue();
    const errors = validate({
      email: vEmail(email),
      password: vPassword(password, true),
      ...(this.isRegister
        ? {
            displayName: vRequired(displayName, '昵称', 30),
            code: vCode(code),
          }
        : {}),
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) {
      this.error.set('请检查表单中标红的字段');
      return;
    }
    this.busy.set(true);
    const payload = {
      email: email.trim(),
      password,
      displayName: displayName.trim(),
      code: code.trim(),
    };
    const request$ = this.isRegister
      ? this.auth.register(payload)
      : this.auth.login({ email: payload.email, password });

    request$.subscribe({
      next: () => {
        if (!this.isRegister) {
          if (this.remember()) this.auth.saveRemembered(payload.email, password);
          else this.auth.clearRemembered();
        }
        this.toast.success(this.isRegister ? '注册成功，欢迎！' : '登录成功');
        const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl') || '/spaces';
        void this.router.navigateByUrl(returnUrl);
      },
      error: (err) => {
        this.busy.set(false);
        this.error.set(apiError(err));
      },
    });
  }

  private startCountdown(): void {
    this.countdown.set(60);
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      const next = this.countdown() - 1;
      this.countdown.set(next);
      if (next <= 0 && this.timer) clearInterval(this.timer);
    }, 1000);
  }

  ngOnDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
