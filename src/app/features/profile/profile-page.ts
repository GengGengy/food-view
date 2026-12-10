import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { apiError } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import { FieldErrors, hasErrors, validate, vPassword, vRequired } from '../../core/validation';
import { AvatarComponent } from '../../shared/avatar.component';
import { TopbarComponent } from '../../shared/topbar.component';

@Component({
  selector: 'app-profile-page',
  imports: [ReactiveFormsModule, RouterLink, TopbarComponent, AvatarComponent],
  templateUrl: './profile-page.html',
  styleUrl: './profile-page.scss',
})
export class ProfilePage {
  private fb = inject(FormBuilder);
  private toast = inject(ToastService);
  readonly auth = inject(AuthService);

  readonly busy = signal(false);
  readonly error = signal('');
  readonly fieldErrors = signal<FieldErrors>({});

  readonly form = this.fb.nonNullable.group({
    email: [{ value: '', disabled: true }],
    displayName: ['', [Validators.required, Validators.maxLength(30)]],
    password: [''],
    allowEmail: [true],
  });

  constructor() {
    const user = this.auth.user();
    this.form.patchValue({
      email: user?.email ?? '',
      displayName: user?.displayName ?? '',
      allowEmail: user?.allowEmail !== false,
    });
  }

  clearError(field: string): void {
    this.error.set('');
    this.fieldErrors.update((errors) => {
      if (!errors[field]) return errors;
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }

  save(): void {
    this.error.set('');
    const { displayName, password, allowEmail } = this.form.getRawValue();
    const errors = validate({
      displayName: vRequired(displayName, '昵称', 30),
      password: vPassword(password, false),
    });
    this.fieldErrors.set(errors);
    if (hasErrors(errors)) {
      this.error.set('请检查表单中标红的字段');
      return;
    }
    this.busy.set(true);
    this.auth
      .updateProfile({
        displayName: displayName.trim(),
        allowEmail,
        ...(password ? { password } : {}),
      })
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.form.patchValue({ password: '' });
          this.toast.success('个人资料已保存');
        },
        error: (err) => {
          this.busy.set(false);
          this.error.set(apiError(err));
        },
      });
  }
}
