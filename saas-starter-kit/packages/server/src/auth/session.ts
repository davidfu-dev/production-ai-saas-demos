import { createHmac, timingSafeEqual } from 'node:crypto';

export interface SessionPayload {
  uid: string;
  role: 'member' | 'admin';
  exp: number;
}

export const SESSION_COOKIE_NAME = 'saas_session';
export const SESSION_MAX_AGE_SECONDS = 604800;

function signature(body: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(body).digest();
}

export function signSessionToken(payload: SessionPayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${signature(body, secret).toString('base64url')}`;
}

export function verifySessionToken(token: string, secret: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  try {
    const given = Buffer.from(parts[1], 'base64url');
    const expected = signature(parts[0], secret);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const payload: unknown = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (typeof payload !== 'object' || payload === null) return null;
    const candidate = payload as Partial<SessionPayload>;
    if (typeof candidate.uid !== 'string' || (candidate.role !== 'member' && candidate.role !== 'admin') || typeof candidate.exp !== 'number' || !Number.isFinite(candidate.exp) || candidate.exp <= Date.now()) return null;
    return { uid: candidate.uid, role: candidate.role, exp: candidate.exp };
  } catch {
    return null;
  }
}

export function sessionCookie(token: string, nodeEnv: string): string {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}${nodeEnv === 'production' ? '; Secure' : ''}`;
}

export function clearSessionCookie(nodeEnv: string): string {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${nodeEnv === 'production' ? '; Secure' : ''}`;
}
