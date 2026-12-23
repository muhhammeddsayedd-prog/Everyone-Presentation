import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { DomainError } from '@eps/domain';

/* c23 (Studio inside Kylon): the secrets of the window sign-in hand-over.
 *
 *   verifier   32 random bytes (43 base64url characters) made by the window. Kept in the window's memory only; sent
 *              once per poll to redeem. Whoever holds it can take the result, so it never leaves that page.
 *   challenge  base64url(sha256(verifier)), 43 characters. The window gives it to its pop-up by postMessage (never in a
 *              URL); the pop-up's server keeps it in a short first-party cookie until Google answers.
 *   key        hex(sha256('eps-frame-signin:v1:' + challenge)): the database row key. Knowing the key does not give the
 *              challenge, nor the challenge the verifier.
 *   PKCE pair  The server's own PKCE verifier/challenge for Google sign-in through Supabase Auth. The verifier is sealed
 *              into the row at start; Google's code is sealed into it on return; the window's redeem opens both and
 *              exchanges them (Auth `/token?grant_type=pkce`) for a new session written into the window's cookies.
 *   boxes      AES-256-GCM with a server-only key (EPS_FRAME_HANDOFF_KEYS), bound by additional data to the row key,
 *              the box's purpose and this site's origin: a box cannot be opened for another row, purpose or site.
 */
const B64U = /^[A-Za-z0-9_-]+$/u;
const KEY_ID = /^[a-z0-9]{1,8}$/u;
export type HandoffKey = { id: string; key: Buffer };
export type BoxPurpose = 'pkce' | 'code';

function invalidRequest(): never { throw new DomainError('INVALID_REQUEST', 'Use the supported sign-in request.', 400); }

/** A 43-character base64url value that decodes to exactly 32 bytes (canonical: no padding bits set). */
function isB64u32(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 43 || !B64U.test(value)) return false;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === 32 && bytes.toString('base64url') === value;
}
export const isVerifier = isB64u32;
export const isChallenge = isB64u32;
export function challengeOf(verifier: string): string {
  if (!isVerifier(verifier)) invalidRequest();
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}
export function handoffKeyOf(challenge: string): string {
  if (!isChallenge(challenge)) invalidRequest();
  return createHash('sha256').update(`eps-frame-signin:v1:${challenge}`, 'utf8').digest('hex');
}

/** RFC 7636 S256 pair: a 64-character verifier from 48 random bytes (allowed range 43–128). */
export function newPkcePair(random: (size: number) => Buffer = randomBytes): { verifier: string; challenge: string } {
  const verifier = random(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier, 'ascii').digest('base64url') };
}

/** EPS_FRAME_HANDOFF_KEYS = "k2:<base64url 32 bytes>,k1:<…>": the first seals, every listed key opens (rotation). */
export function parseHandoffKeys(raw: string | undefined): HandoffKey[] | null {
  if (!raw) return null;
  const keys = raw.split(',').map(part => part.trim()).filter(Boolean).map(part => {
    const [id, value, ...rest] = part.split(':');
    if (rest.length || !id || !KEY_ID.test(id) || !isB64u32(value)) throw new Error('EMBED_CONFIGURATION_INVALID: EPS_FRAME_HANDOFF_KEYS must be "id:<base64url 32 bytes>", comma separated');
    return { id, key: Buffer.from(value, 'base64url') };
  });
  if (!keys.length || new Set(keys.map(key => key.id)).size !== keys.length) throw new Error('EMBED_CONFIGURATION_INVALID: EPS_FRAME_HANDOFF_KEYS has no key or repeats a key id');
  return keys;
}

function additionalData(handoffKey: string, purpose: BoxPurpose, origin: string): Buffer {
  return Buffer.from(`eps-frame-signin:v1|${handoffKey}|${purpose}|${origin}`, 'utf8');
}
export function seal(keys: HandoffKey[], plaintext: string, handoffKey: string, purpose: BoxPurpose, origin: string, random: (size: number) => Buffer = randomBytes): string {
  const current = keys[0]; const iv = random(12);
  const cipher = createCipheriv('aes-256-gcm', current.key, iv);
  cipher.setAAD(additionalData(handoffKey, purpose, origin));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return `v1.${current.id}.${iv.toString('base64url')}.${body.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}`;
}
/** Throws (never returns partial data) when the box is malformed, from an unknown key, or bound elsewhere. */
export function open(keys: HandoffKey[], box: string, handoffKey: string, purpose: BoxPurpose, origin: string): string {
  const parts = box.split('.');
  if (parts.length !== 5 || parts[0] !== 'v1' || !parts.slice(2).every(part => B64U.test(part))) throw new Error('FRAME_BOX_INVALID');
  const key = keys.find(candidate => candidate.id === parts[1]);
  if (!key) throw new Error('FRAME_BOX_KEY_UNKNOWN');
  const iv = Buffer.from(parts[2], 'base64url'); const tag = Buffer.from(parts[4], 'base64url');
  if (iv.length !== 12 || tag.length !== 16) throw new Error('FRAME_BOX_INVALID');
  const decipher = createDecipheriv('aes-256-gcm', key.key, iv);
  decipher.setAAD(additionalData(handoffKey, purpose, origin)); decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8');
}

/** Supabase Auth's Google authorize address for this hand-over (PKCE S256). Returns to the existing, already allowed
 * callback address; the callback recognises the hand-over by the pop-up's short first-party cookie. */
export function frameAuthorizeUrl(centralUrl: string, baseUrl: string, pkceChallenge: string): string {
  const url = new URL('/auth/v1/authorize', centralUrl);
  url.searchParams.set('provider', 'google');
  url.searchParams.set('redirect_to', `${baseUrl}/api/auth/callback`);
  url.searchParams.set('code_challenge', pkceChallenge);
  url.searchParams.set('code_challenge_method', 's256');
  return url.toString();
}

export type SessionTokens = { access_token: string; refresh_token: string };
/** One code exchange with Supabase Auth's documented PKCE grant. The response body is never logged or returned. */
export async function exchangePkceCode(input: { centralUrl: string; publishableKey: string; code: string; verifier: string; fetch?: typeof fetch }): Promise<SessionTokens> {
  const failed = () => new DomainError('FRAME_SIGNIN_FAILED', 'Google sign-in could not be completed. Try again.', 422, { reason: 'exchange_failed' });
  let response: Response;
  try {
    response = await (input.fetch ?? fetch)(new URL('/auth/v1/token?grant_type=pkce', input.centralUrl), {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { apikey: input.publishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth_code: input.code, code_verifier: input.verifier }),
    });
  } catch { throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Central authentication is temporarily unavailable.', 503, {}, true); }
  if (response.status >= 500) throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Central authentication is temporarily unavailable.', 503, {}, true);
  if (!response.ok) throw failed();
  let body: unknown;
  try { body = await response.json(); } catch { throw failed(); }
  const session = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  if (typeof session.access_token !== 'string' || typeof session.refresh_token !== 'string' || !session.access_token || !session.refresh_token
    || session.access_token.length > 16384 || session.refresh_token.length > 1024) throw failed();
  return { access_token: session.access_token, refresh_token: session.refresh_token };
}

