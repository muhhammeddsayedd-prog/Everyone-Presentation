import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createServerClient, type CookieMethodsServer, type CookieOptionsWithName } from '@supabase/ssr';
import { DomainError } from '@eps/domain';
import { checkedCentralConfig, type CentralConfig } from './config.ts';

const requestClients = new WeakMap<SupabaseClient, { accessToken?: string }>();
export interface RequestCookies {
  getAll: CookieMethodsServer['getAll'];
  setAll: NonNullable<CookieMethodsServer['setAll']>;
}
/** c23 (Studio inside Kylon): `standard` is the normal browser tab, unchanged. `embedded` is the session of Studio
 * running inside Kylon's window: its own cookie names, `SameSite=None; Secure; Partitioned`, so the browser keeps it
 * only for Studio-inside-Kylon (it is never sent to Studio in a normal tab, nor the normal session to the window). */
export type CookieProfile = 'standard' | 'embedded';
export interface RequestServerConfig extends CentralConfig { cookies: RequestCookies; secureCookies?: boolean; cookieProfile?: CookieProfile }
/** The window session's cookie name (chunked as `<name>.0`, `<name>.1` … by @supabase/ssr). */
export const EMBEDDED_SESSION_COOKIE = 'eps-frame-auth-token';
export function isEmbeddedSessionCookie(name: string): boolean {
  return name === EMBEDDED_SESSION_COOKIE || name.startsWith(`${EMBEDDED_SESSION_COOKIE}.`);
}
/** Cookie attributes per profile. Removals reuse them (the library deletes with the same options), which a Partitioned
 * cookie needs: a delete without `Partitioned` would not reach it. */
export function sessionCookieOptions(profile: CookieProfile, secure: boolean): CookieOptionsWithName {
  return profile === 'embedded'
    ? { name: EMBEDDED_SESSION_COOKIE, path: '/', httpOnly: true, sameSite: 'none', secure: true, partitioned: true }
    : { path: '/', httpOnly: true, sameSite: 'lax', secure };
}
export interface CentralClientOptions { fetch?: typeof fetch }

function assertServer() {
  if (typeof window !== 'undefined') throw new DomainError('SERVER_CONTEXT_REQUIRED', 'The central user client must be created on the server.', 503);
}
/** Declares this release's response contract to the Data API (m21). Requests without it get the previous release's
 * response shapes, which keeps the previous web/MCP release working during a rollout or rollback. */
export const CENTRAL_CONTRACT_HEADER = 'X-EPS-Contract';
/** Cycle 11 adds role cast filters and role fit (m38); cycle 12 adds live links, person feedback, Never links and the
 * automatic project access setting (m48); cycle 14 adds folder-sourced members (m69g); c19 S8 adds created_at on the
 * role, slot and assignment lists (m84); c25 adds private projects (owners, admins, delivery/member on invite answers,
 * the members-list owner, personal folder state with hidden/shared_row_version/access, group can_manage). The database
 * sends each release's keys only to that contract or later. */
export const CENTRAL_CONTRACT = '2026-12-cycle25';
export function withCentralContract(init?: RequestInit): Headers {
  const headers = new Headers(init?.headers); headers.set(CENTRAL_CONTRACT_HEADER, CENTRAL_CONTRACT); return headers;
}
/** Calls whose database budget is longer than the 8 s role default (m65 sets these functions' statement_timeout):
 * the client waits a little longer than the database would, so a slow export reports the database's answer. */
export const LONG_RPC_DEADLINES_MS: Record<string, number> = { eps_generate_version: 55_000, eps_get_workspace_review: 30_000, eps_request_workspace_review_fit: 30_000 };
export function requestDeadlineMs(input: RequestInfo | URL): number {
  try {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const match = /\/rest\/v1\/rpc\/([a-z0-9_]+)$/u.exec(url.pathname);
    return (match && LONG_RPC_DEADLINES_MS[match[1]]) || 15_000;
  } catch { return 15_000; }
}
function privateFetch(fetcher: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const deadline = AbortSignal.timeout(requestDeadlineMs(input));
    const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
    try { return await fetcher(input, { ...init, headers: withCentralContract(init), signal, cache: 'no-store', redirect: 'error' }); }
    catch { throw new TypeError('Central request failed.'); }
  };
}

/** Create once per incoming server request. The caller must apply both cookies and cache headers. */
export function createRequestServerClient(input: RequestServerConfig, options: CentralClientOptions = {}): SupabaseClient {
  assertServer();
  const config = checkedCentralConfig(input);
  if (!input.cookies || typeof input.cookies.getAll !== 'function' || typeof input.cookies.setAll !== 'function') throw new DomainError('CENTRAL_COOKIE_ADAPTER_REQUIRED', 'Provide request-scoped getAll and setAll cookie handlers, including response cache headers.', 503);
  const production = process.env.NODE_ENV === 'production';
  if (production && input.secureCookies === false) throw new DomainError('SECURE_COOKIES_REQUIRED', 'Production authentication requires secure cookies.', 503);
  const cookieOptions = sessionCookieOptions(input.cookieProfile === 'embedded' ? 'embedded' : 'standard', input.secureCookies ?? production);
  const client = createServerClient(config.url, config.publishableKey, {
    cookies: {
      getAll: () => input.cookies.getAll(),
      setAll: (cookies, headers) => input.cookies.setAll(cookies, headers),
    }, cookieOptions,
    global: { fetch: privateFetch(options.fetch) },
  });
  requestClients.set(client, {});
  return client;
}

/** For authenticated HTTP/MCP bearer requests. Never persists or refreshes an access token. */
export function createBearerUserClient(input: CentralConfig & { accessToken: string }, options: CentralClientOptions = {}): SupabaseClient {
  assertServer();
  const config = checkedCentralConfig(input);
  if (typeof input.accessToken !== 'string' || !input.accessToken || input.accessToken.length > 16_384 || /\s/u.test(input.accessToken) || input.accessToken.startsWith('sb_')) throw new DomainError('AUTH_REQUIRED', 'Provide the acting user access token.', 401);
  try {
    const payload = JSON.parse(Buffer.from(input.accessToken.split('.')[1] ?? '', 'base64url').toString('utf8'));
    if (payload.role === 'service_role' || payload.role === 'supabase_admin') throw new DomainError('PRIVILEGED_TOKEN_FORBIDDEN', 'Privileged service tokens cannot act as application users.', 403);
  } catch (error) { if (error instanceof DomainError) throw error; /* Auth server validates opaque/malformed tokens below. */ }
  const client = createClient(config.url, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${input.accessToken}` }, fetch: privateFetch(options.fetch) },
  });
  requestClients.set(client, { accessToken: input.accessToken });
  return client;
}

/** c23: a client that acts as nobody (the `anon` role, no session, no cookies), for the window sign-in handoff
 * functions, which run before anyone is signed in. It can reach only what `anon` is granted. */
export function createAnonCentralClient(input: CentralConfig, options: CentralClientOptions = {}): SupabaseClient {
  assertServer();
  const config = checkedCentralConfig(input);
  return createClient(config.url, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: privateFetch(options.fetch) },
  });
}

export interface VerifiedCentralIdentity { principal_id: string; email: string | null }
const verifications = new WeakMap<SupabaseClient, Promise<VerifiedCentralIdentity>>();
/** Asks Auth (GoTrue `/user`) whether this request's session is still valid: signature, expiry, a signed-out or
 * revoked session and a deleted user are all rejected there. A client lives for one incoming request, so its answer
 * is shared by every service that request composes (one Auth round trip per request instead of one per service).
 * A failed check is shared too, so one request never mixes verified and unverified service calls. */
export function verifyCentralUser(client: SupabaseClient): Promise<VerifiedCentralIdentity> {
  const context = requestClients.get(client);
  if (!context) return Promise.reject(new DomainError('USER_SCOPED_CLIENT_REQUIRED', 'Create a fresh user-scoped central client for this request.', 503));
  let verification = verifications.get(client);
  if (!verification) { verification = verifyWithAuth(client, context); verifications.set(client, verification); }
  return verification;
}
async function verifyWithAuth(client: SupabaseClient, context: { accessToken?: string }): Promise<VerifiedCentralIdentity> {
  try {
    const { data, error } = await client.auth.getUser(context.accessToken);
    if (error) {
      if (error.status === 429) throw new DomainError('AUTH_RATE_LIMITED', 'Central authentication is temporarily rate limited. Try again shortly.', 429, {}, true);
      if (error.status === undefined || error.status === 0 || error.status === 408 || error.status >= 500) throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Central authentication is temporarily unavailable.', 503, {}, true);
      throw new DomainError('AUTH_REQUIRED', 'Sign in with an authorized business account.', 401);
    }
    if (!data.user || !data.user.id || data.user.is_anonymous || data.user.role !== 'authenticated') throw new DomainError('AUTH_REQUIRED', 'Sign in with an authorized business account.', 401);
    return Object.freeze({ principal_id: data.user.id, email: data.user.email ?? null });
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Central authentication is temporarily unavailable.', 503, {}, true);
  }
}
