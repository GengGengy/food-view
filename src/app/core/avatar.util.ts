/**
 * 根据名称实时生成头像：取首字符 + 稳定色相。
 * 用户没有真实头像，全部场景统一用该工具生成，后端无需返回头像字段。
 */

/** 简单稳定的字符串哈希，保证同名同色 */
export function nameHash(name: string): number {
  let hash = 0;
  const text = (name ?? '').trim();
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/**
 * 取名称的后两个字符作为头像文字（按需求）。
 * 邮箱形式的名称先取 @ 前的部分，避免出现 ".dev" 这种结果。
 */
export function avatarInitial(name: string): string {
  let text = (name ?? '').trim();
  if (!text) return '?';
  if (text.includes('@')) text = text.split('@')[0];
  const chars = Array.from(text);
  const tail = chars.slice(-2).join('');
  return /^[a-z]+$/.test(tail) ? tail.toUpperCase() : tail;
}

/** 生成稳定的双色渐变，作为头像背景 */
export function avatarGradient(name: string): string {
  const hue = nameHash(name) % 360;
  const hue2 = (hue + 38) % 360;
  return `linear-gradient(135deg, hsl(${hue} 68% 56%), hsl(${hue2} 72% 46%))`;
}
