/**
 * 统一的前端表单校验工具。
 * 所有校验函数返回 string | null（错误文案 / 通过）。
 * 页面把各字段结果交给 validate() 汇总成字段错误字典，模板按字段展示。
 */

/** 字段错误字典：key 为字段名，value 为错误文案 */
export type FieldErrors = Record<string, string>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_RE = /^\d{6}$/;

/** 汇总校验结果，只保留有错误的字段 */
export function validate(fields: Record<string, string | null>): FieldErrors {
  const errors: FieldErrors = {};
  for (const [key, message] of Object.entries(fields)) {
    if (message) errors[key] = message;
  }
  return errors;
}

/** 是否有错误 */
export function hasErrors(errors: FieldErrors): boolean {
  return Object.keys(errors).length > 0;
}

/** 必填 + 最大长度（自动 trim 后判断） */
export function vRequired(value: string | number | null | undefined, label: string, max = 100): string | null {
  const s = value == null ? '' : String(value).trim();
  if (!s) return `请填写${label}`;
  if (s.length > max) return `${label}不能超过 ${max} 个字符`;
  return null;
}

/** 选填 + 最大长度 */
export function vOptional(value: string | null | undefined, label: string, max = 500): string | null {
  const s = (value ?? '').trim();
  if (s.length > max) return `${label}不能超过 ${max} 个字符`;
  return null;
}

/** 邮箱格式 */
export function vEmail(value: string, label = '邮箱'): string | null {
  const s = (value ?? '').trim();
  if (!s) return `请填写${label}`;
  if (s.length > 254) return `${label}过长`;
  if (!EMAIL_RE.test(s)) return `${label}格式不正确`;
  return null;
}

/** 6 位数字验证码 */
export function vCode(value: string): string | null {
  const s = (value ?? '').trim();
  if (!s) return '请填写验证码';
  if (!CODE_RE.test(s)) return '验证码为 6 位数字';
  return null;
}

/** 密码：必填，长度区间；选填时传 required=false */
export function vPassword(value: string, required = true, min = 6, max = 64): string | null {
  const s = value ?? '';
  if (!s) return required ? '请填写密码' : null;
  if (s.length < min) return `密码至少 ${min} 位`;
  if (s.length > max) return `密码不能超过 ${max} 位`;
  return null;
}

/** http(s) 链接（选填，留空通过） */
export function vUrl(value: string, label = '链接'): string | null {
  const s = (value ?? '').trim();
  if (!s) return null;
  if (s.length > 500) return `${label}过长`;
  try {
    const url = new URL(s);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return `${label}需以 http:// 或 https:// 开头`;
  } catch {
    return `${label}格式不正确`;
  }
  return null;
}

/** 整数范围校验（含边界）。required=false 时空值通过 */
export function vInt(value: number | string | null | undefined, label: string, min: number, max: number, required = true): string | null {
  if (value == null || value === '') return required ? `请填写${label}` : null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n)) return `${label}必须是整数`;
  if (n < min || n > max) return `${label}需在 ${min} ~ ${max} 之间`;
  return null;
}

/** 数字范围校验（可含小数） */
export function vNumber(value: number | string | null | undefined, label: string, min: number, max: number, required = true): string | null {
  if (value == null || value === '') return required ? `请填写${label}` : null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return `${label}必须是数字`;
  if (n < min || n > max) return `${label}需在 ${min} ~ ${max} 之间`;
  return null;
}

/** 非空数组校验 */
export function vNonEmpty(list: unknown[] | null | undefined, label: string): string | null {
  return list && list.length > 0 ? null : `请至少选择一项${label}`;
}
