export interface JwtPayload {
  sub: string;
  exp: number;
  iat?: number;
  email?: string;
  displayName?: string;
  isAdmin?: boolean;
}

/** 解析 JWT 载荷（正确按 UTF-8 解码，支持中文 displayName） */
export function decodeJwt(token: string | null): JwtPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json) as JwtPayload;
  } catch {
    return null;
  }
}

export function isTokenExpired(token: string | null): boolean {
  const payload = decodeJwt(token);
  if (!payload) return true;
  return payload.exp * 1000 <= Date.now();
}
