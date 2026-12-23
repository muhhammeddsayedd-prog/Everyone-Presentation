import { DomainError } from '@eps/domain';
import type { CentralFrameSignin } from '@eps/central';
import { challengeOf, frameAuthorizeUrl, handoffKeyOf, isChallenge, newPkcePair, open, seal, type HandoffKey, type SessionTokens } from './frame-handoff';
import { failure, json, NO_STORE, readJson } from './http';

/* c23 (Studio inside Kylon): signing Studio in inside Kylon's window, step by step.
 *
 *  1. The window (Studio inside Kylon) makes a verifier, opens a pop-up on /auth/frame and gives the pop-up the
 *     challenge by postMessage.
 *  2. Pop-up → POST /api/auth/frame/start {challenge}: a pending hand-over (sealed PKCE verifier) is stored, the
 *     challenge goes into a 10-minute first-party cookie, and the Google authorize address comes back.
 *  3. Google → Supabase Auth → GET /api/auth/callback?code=… (the pop-up): the code is sealed into the hand-over. The
 *     pop-up gets no session. It shows "Return to Kylon" and tells its opener, if Google left it one.
 *  4. Window → POST /api/auth/frame/redeem {verifier}, polling: once ready, the server takes the hand-over (once),
 *     exchanges the code and writes a NEW session into the window's own partitioned cookies.
 *
 * Every request must come from Studio's own pages (exact Origin and Host, Sec-Fetch-Site: same-origin).
 */
export const FRAME_LINK_COOKIE = 'eps_frame_link';
export const FRAME_PROBE_COOKIE = 'eps-frame-probe';
const LINK_SECONDS = 600;

export interface FrameSigninConfig {
  enabled: boolean; baseUrl: string; centralUrl: string; publishableKey: string;
  /** null when EPS_FRAME_HANDOFF_KEYS is not set: the routes answer EMBED_NOT_CONFIGURED. */
  keys: HandoffKey[] | null;
}
export interface FrameSigninDeps {
  config: FrameSigninConfig;
  store: CentralFrameSignin;
  /** Rate limit by a request fingerprint; throws RATE_LIMITED. */
  limit(bucket: 'start' | 'redeem' | 'probe', request: Request): void;
  exchange(code: string, pkceVerifier: string): Promise<SessionTokens>;
  /** Writes the session into the window's partitioned cookies; returns their total size in bytes. */
  establish(tokens: SessionTokens): Promise<{ cookieBytes: number }>;
}

function notEnabled(): never { throw new DomainError('EMBED_NOT_ENABLED', 'Signing in inside Kylon is not switched on for this site. Open Studio in a new tab.', 404); }
function notConfigured(): never { throw new DomainError('EMBED_NOT_CONFIGURED', 'Signing in inside Kylon is not set up on this site yet. Open Studio in a new tab.', 503); }
function denied(): never { throw new DomainError('ACCESS_DENIED', 'Use Studio’s own page to sign in.', 403); }

/** Studio's own pages only: exact Host and Origin, and the browser's own statement that the call is same-origin. */
export function assertStudioPageRequest(request: Request, baseUrl: string): void {
  const expected = new URL(baseUrl); const origin = request.headers.get('origin');
  if (request.headers.get('host') !== expected.host) denied();
  // Browsers leave Origin out of same-origin GET requests; any other method must carry exactly ours.
  if (request.method === 'GET' || request.method === 'HEAD' ? origin !== null && origin !== expected.origin : origin !== expected.origin) denied();
  if (request.headers.get('sec-fetch-site') !== 'same-origin') denied();
}
function ready(config: FrameSigninConfig): HandoffKey[] {
  if (!config.enabled) notEnabled();
  if (!config.keys) notConfigured();
  return config.keys;
}
function onlyKeys(body: unknown, keys: string[]): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DomainError('INVALID_REQUEST', 'Use the supported sign-in request.', 400);
  const record = body as Record<string, unknown>;
  if (Object.keys(record).length !== keys.length || !keys.every(key => Object.hasOwn(record, key))) throw new DomainError('INVALID_REQUEST', 'Use the supported sign-in request.', 400);
  return record;
}
export function linkCookie(challenge: string | null, secure: boolean): string {
  const flags = `Path=/api/auth; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  return challenge === null ? `${FRAME_LINK_COOKIE}=; ${flags}; Max-Age=0` : `${FRAME_LINK_COOKIE}=${challenge}; ${flags}; Max-Age=${LINK_SECONDS}`;
}
export function readCookie(request: Request, name: string): string | null {
  const values = (request.headers.get('cookie') ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith(`${name}=`)).map(part => part.slice(name.length + 1));
  // An empty value is a cleared cookie (some layers drop the clearing Max-Age=0): treat it as absent.
  return values.length === 1 && values[0] !== '' ? values[0] : null;
}

/** 2. The pop-up starts a hand-over. */
export async function handleFrameStart(request: Request, deps: FrameSigninDeps): Promise<Response> {
  try {
    const { config } = deps; const keys = ready(config);
    assertStudioPageRequest(request, config.baseUrl);
    deps.limit('start', request);
    const { challenge } = onlyKeys(await readJson(request, 1024), ['challenge']);
    if (!isChallenge(challenge)) throw new DomainError('INVALID_REQUEST', 'Use the supported sign-in request.', 400);
    const handoffKey = handoffKeyOf(challenge);
    const pkce = newPkcePair();
    const started = await deps.store.start(handoffKey, seal(keys, pkce.verifier, handoffKey, 'pkce', config.baseUrl));
    const response = json({ url: frameAuthorizeUrl(config.centralUrl, config.baseUrl, pkce.challenge), expires_at: started.expires_at });
    response.headers.append('Set-Cookie', linkCookie(challenge, config.baseUrl.startsWith('https:')));
    return response;
  } catch (error) { return failure(error); }
}

/** 3. Google's answer, when this callback belongs to a window sign-in (the pop-up's link cookie). null: not ours, the
 * normal sign-in callback handles it. The pop-up never gets a session and never sees the eps_auth_next cookie used. */
export async function handleFrameCallback(request: Request, deps: FrameSigninDeps): Promise<Response | null> {
  const challenge = readCookie(request, FRAME_LINK_COOKIE);
  if (challenge === null) return null;
  const { config } = deps; const secure = config.baseUrl.startsWith('https:');
  let outcome: 'ready' | 'failed' = 'failed';
  if (config.enabled && config.keys && isChallenge(challenge)) {
    const params = new URL(request.url).searchParams; const code = params.get('code'); const error = params.get('error');
    const handoffKey = handoffKeyOf(challenge);
    try {
      if (code && code.length <= 2048 && /^[A-Za-z0-9._~-]+$/u.test(code)) {
        outcome = (await deps.store.deposit(handoffKey, { codeBox: seal(config.keys, code, handoffKey, 'code', config.baseUrl) })).state;
      } else {
        await deps.store.deposit(handoffKey, { failure: error === 'access_denied' ? 'cancelled' : 'provider_error' });
      }
    } catch { outcome = 'failed'; /* Expired, already used, or the database is away: the window shows Try again. */ }
  }
  return new Response(null, { status: 303, headers: { ...NO_STORE, Location: `${config.baseUrl}/auth/frame/done?outcome=${outcome}`, 'Set-Cookie': linkCookie(null, secure) } });
}

export type RedeemStatus = { status: 'pending'; retry_after_ms: number } | { status: 'signed_in'; cookie_bytes: number };
/** 4. The window takes the result: pending (202) until Google sign-in is done, then signed in (200), once. */
export async function handleFrameRedeem(request: Request, deps: FrameSigninDeps): Promise<Response> {
  try {
    const { config } = deps; const keys = ready(config);
    assertStudioPageRequest(request, config.baseUrl);
    deps.limit('redeem', request);
    const { verifier } = onlyKeys(await readJson(request, 1024), ['verifier']);
    const handoffKey = handoffKeyOf(challengeOf(verifier as string));
    const taken = await deps.store.redeem(handoffKey);
    switch (taken.state) {
      case 'pending': return json({ status: 'pending', retry_after_ms: 1500 } satisfies RedeemStatus, undefined, 202);
      case 'failed': throw new DomainError('FRAME_SIGNIN_FAILED', taken.failure === 'cancelled' ? 'Google sign-in was cancelled. Try again when you are ready.' : 'Google sign-in could not be completed. Try again.', 422, { reason: taken.failure });
      case 'consumed': throw new DomainError('FRAME_SIGNIN_USED', 'This sign-in was already used. Start a new one.', 409);
      case 'expired': throw new DomainError('FRAME_SIGNIN_EXPIRED', 'This sign-in took too long. Start a new one.', 410);
      case 'unknown': throw new DomainError('FRAME_SIGNIN_UNKNOWN', 'This sign-in is unknown. Start a new one.', 404);
    }
    let pkceVerifier: string; let code: string;
    try { pkceVerifier = open(keys, taken.pkce_box, handoffKey, 'pkce', config.baseUrl); code = open(keys, taken.code_box, handoffKey, 'code', config.baseUrl); }
    catch { throw new DomainError('FRAME_SIGNIN_FAILED', 'This sign-in could not be read. Start a new one.', 422, { reason: 'unreadable' }); }
    const established = await deps.establish(await deps.exchange(code, pkceVerifier));
    return json({ status: 'signed_in', cookie_bytes: established.cookieBytes } satisfies RedeemStatus);
  } catch (error) { return failure(error); }
}

/** Can this browser keep a cookie for Studio inside Kylon? POST sets a 2-minute partitioned test cookie, GET reads it. */
export function handleFrameProbe(request: Request, deps: Pick<FrameSigninDeps, 'config' | 'limit'>): Response {
  try {
    if (!deps.config.enabled) notEnabled();
    assertStudioPageRequest(request, deps.config.baseUrl);
    deps.limit('probe', request);
    if (request.method === 'POST') {
      const response = json({ set: true });
      response.headers.append('Set-Cookie', `${FRAME_PROBE_COOKIE}=1; Path=/api/auth/frame/probe; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=120`);
      return response;
    }
    return json({ partitioned_cookies: readCookie(request, FRAME_PROBE_COOKIE) === '1' });
  } catch (error) { return failure(error); }
}
