import { cookies } from 'next/headers';

/* Where a sign-in returns to. Only fixed same-origin paths are accepted (never a caller-supplied URL), and the choice
   travels in a short-lived HttpOnly cookie so the Auth redirect URL itself never changes. The invite accept page keeps
   its link token in the browser's storage, so the path carries no secret. */
export const AUTH_NEXT_COOKIE = 'eps_auth_next';
const ALLOWED = new Set(['/invite']);

export function allowedNext(value: unknown): string | null { return typeof value === 'string' && ALLOWED.has(value) ? value : null; }

export async function rememberNext(value: unknown, secure: boolean) {
  const next = allowedNext(value);
  if (!next) return;
  (await cookies()).set(AUTH_NEXT_COOKIE, next, { httpOnly: true, sameSite: 'lax', secure, path: '/api/auth', maxAge: 60 * 60 });
}

/** Read and clear the remembered destination (callback only). */
export async function takeNext(): Promise<string | null> {
  const jar = await cookies();
  const next = allowedNext(jar.get(AUTH_NEXT_COOKIE)?.value);
  if (jar.get(AUTH_NEXT_COOKIE)) jar.delete({ name: AUTH_NEXT_COOKIE, path: '/api/auth' });
  return next;
}
