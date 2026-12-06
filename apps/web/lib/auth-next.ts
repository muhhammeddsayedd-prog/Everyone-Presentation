import { cookies } from 'next/headers';

/* Where a sign-in returns to. Only fixed same-origin paths are accepted (never a caller-supplied URL), and the choice
   travels in a short-lived HttpOnly cookie so the Auth redirect URL itself never changes. The invite accept page keeps
   its link token in the browser's storage, so the path carries no secret. */
export const AUTH_NEXT_COOKIE = 'eps_auth_next';
const ALLOWED = new Set(['/invite']);
/* The OAuth consent page (Claude connecting): returns to the same authorization request after Google sign-in. The id is
   the provider's 32-character base32 handle, not a secret; the page re-checks it against the signed-in session. */
const CONSENT = /^\/oauth\/consent\?authorization_id=[a-z2-7]{32}$/u;

export function allowedNext(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 80 && (ALLOWED.has(value) || CONSENT.test(value)) ? value : null;
}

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
