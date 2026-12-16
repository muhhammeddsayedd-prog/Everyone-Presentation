import { createHash } from 'node:crypto';
import { createBearerUserClient, readCentralConfig, type CentralConfig } from '@eps/central';
import { DomainError } from '@eps/domain';
import type { McpSessionCheck, McpSessionState } from './mcp-auth.ts';
import { readMcpAuthConfig } from './mcp-auth-config.ts';
import { MCP_ATOMIC_CAPABILITIES } from './mcp-capabilities.ts';
import { readRuntimeConfig } from './config.ts';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
function unavailable(): never {
  throw new DomainError('MCP_SESSION_VALIDATION_UNAVAILABLE', 'Studio delegated-session validation is unavailable. Check the reviewed migration and Auth configuration.', 503, {}, true);
}
function identifier(value: unknown): value is string { return typeof value === 'string' && UUID.test(value); }

/** Closed projection from a narrow own-session RPC. Never accept provider record payloads. */
export function parseMcpCentralSession(value: unknown): McpSessionState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return unavailable();
  const object = value as Record<string, unknown>;
  if (Object.keys(object).sort().join(',') !== 'active,capabilities,client_id,principal_id,session_id'
    || typeof object.active !== 'boolean' || !Array.isArray(object.capabilities) || object.capabilities.length > 64
    || object.capabilities.some(item => typeof item !== 'string' || !MCP_ATOMIC_CAPABILITIES.has(item))
    || new Set(object.capabilities).size !== object.capabilities.length
    || !['principal_id', 'session_id', 'client_id'].every(key => identifier(object[key]) || !object.active && object[key] === null)
    || !object.active && object.capabilities.length !== 0) return unavailable();
  return Object.freeze({ active: object.active, principalId: object.principal_id as string | null,
    sessionId: object.session_id as string | null, clientId: object.client_id as string | null,
    capabilities: Object.freeze((object.capabilities as string[]).slice()) });
}

/** c19 (S5): per attempt. The check itself is a few milliseconds (live mean 4 ms, max 41 ms); a longer wait is a busy
 * database or connection pool, which one quick retry often outlasts. Two attempts + the pause stay near the old 5 s. */
export const MCP_SESSION_CHECK_ATTEMPT_MS = 2500;
export const MCP_SESSION_CHECK_RETRY_PAUSE_MS = 300;
// PostgREST could not reach or use a database connection, or the statement was cancelled: worth one more try.
const TRANSIENT_CODES = new Set(['PGRST000', 'PGRST001', 'PGRST002', 'PGRST003', '57014', '57P01', '53300', '08000', '08003', '08006']);
class TransientSessionCheck extends Error {}

/** The bearer is already signature/resource validated; this RPC rechecks its actual central session. A timeout or a
 * transient database/connection failure is retried once after a short pause before it is reported unavailable (503);
 * an answer from the database (active or not) is never retried. */
export function createMcpCentralSessionCheck(central: CentralConfig, resourceUrl: string,
  options: { fetch?: typeof fetch; attemptMs?: number; retryPauseMs?: number; sleep?: (ms: number) => Promise<void> } = {}): McpSessionCheck {
  const attemptMs = options.attemptMs ?? MCP_SESSION_CHECK_ATTEMPT_MS; const pauseMs = options.retryPauseMs ?? MCP_SESSION_CHECK_RETRY_PAUSE_MS;
  const sleep = options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  return async input => {
    if (input.resourceUrl !== resourceUrl || !identifier(input.principalId) || !identifier(input.sessionId) || !identifier(input.clientId)) return unavailable();
    const attempt = async () => {
      let result: { data: unknown; error: { code?: string } | null; status?: number };
      let client: ReturnType<typeof createBearerUserClient>;
      try {
        client = createBearerUserClient({ ...central, accessToken: input.accessToken }, options);
        result = await client.rpc('eps_validate_own_oauth_session', { p_resource: resourceUrl }).abortSignal(AbortSignal.timeout(attemptMs));
      } catch { throw new TransientSessionCheck(); }
      if (result.error) {
        // status 0: the request itself failed (timeout/abort/network); 5xx and connection/cancel codes: database side.
        const status = typeof result.status === 'number' ? result.status : 0;
        if (status === 0 || status >= 500 || TRANSIENT_CODES.has(String(result.error.code ?? ''))) throw new TransientSessionCheck();
        return unavailable();
      }
      const state = parseMcpCentralSession(result.data);
      // c18 (m81): note the accepted Claude token (guidance only, at most every 5 minutes per session; never blocks).
      if (state.active && state.sessionId && claudeUseDue(state.sessionId)) await noteClaudeUse(client, resourceUrl);
      return state;
    };
    try { return await attempt(); }
    catch (error) { if (!(error instanceof TransientSessionCheck)) throw error; }
    await sleep(pauseMs);
    try { return await attempt(); }
    catch (error) { if (error instanceof DomainError) throw error; return unavailable(); }
  };
}

export interface McpSessionCacheOptions { ttlMs?: number; maxEntries?: number; now?: () => number }
export const MCP_SESSION_CACHE_TTL_MS = 60_000;
export const MCP_SESSION_CACHE_MAX_ENTRIES = 500;

/** c19 (S5): remembers a successful (active) session check for 60 s per token, in this process only, keyed by a hash
 * of the bearer and the identity it was checked for (the token itself is never stored). The resource gate still
 * verifies the token's signature, expiry, audience and delegation on every request before this runs, so an expired
 * or forged token is refused as before; only the database recheck is skipped. A refused, inactive or failed check is
 * never remembered. Consequence: a session revoked in the database keeps working on an already-checked token for at
 * most 60 s (ttlMs) on each server instance. Concurrent checks of one token share one database call. */
export function cachedMcpSessionCheck(check: McpSessionCheck, options: McpSessionCacheOptions = {}): McpSessionCheck {
  const ttl = options.ttlMs ?? MCP_SESSION_CACHE_TTL_MS; const max = options.maxEntries ?? MCP_SESSION_CACHE_MAX_ENTRIES;
  const now = options.now ?? Date.now;
  if (!Number.isSafeInteger(ttl) || ttl < 0 || ttl > 300_000 || !Number.isSafeInteger(max) || max < 1) throw new Error('Invalid session cache bounds.');
  const remembered = new Map<string, { state: McpSessionState; until: number }>();
  const inFlight = new Map<string, Promise<McpSessionState>>();
  const keyOf = (input: Parameters<McpSessionCheck>[0]) => createHash('sha256')
    .update([input.accessToken, input.principalId, input.sessionId, input.clientId, input.resourceUrl].join('\u0000'), 'utf8').digest('hex');
  const usable = (input: Parameters<McpSessionCheck>[0], state: McpSessionState) => Boolean(state) && state.active === true
    && state.principalId === input.principalId && state.sessionId === input.sessionId && state.clientId === input.clientId;
  return async input => {
    const key = keyOf(input); const at = now();
    const hit = remembered.get(key);
    if (hit) { if (at < hit.until) return hit.state; remembered.delete(key); }
    const shared = inFlight.get(key); if (shared) return shared;
    const pending = (async () => {
      const state = await check(input);
      if (ttl > 0 && usable(input, state)) {
        for (const [entry, value] of remembered) { if (remembered.size < max && value.until > at) break; remembered.delete(entry); }
        remembered.set(key, { state, until: now() + ttl });
      }
      return state;
    })();
    inFlight.set(key, pending);
    try { return await pending; } finally { inFlight.delete(key); }
  };
}

/* c18 (m81, owner decision 2026-12-16): each accepted Claude token leaves a note, so the welcome guide, Home, Profile and
   the account menu can show "Claude is connected" (GET /me/claude-connection). The database re-checks the token and
   writes at most every 5 minutes per session; this process also skips calls it made in the last 5 minutes. The note is
   guidance only: it never decides access, and a failure or timeout never blocks the MCP request. */
const NOTE_EVERY_MS = 5 * 60_000;
const noted = new Map<string, number>();
export function claudeUseDue(sessionId: string, now = Date.now()): boolean {
  const last = noted.get(sessionId);
  if (last !== undefined && now - last < NOTE_EVERY_MS) return false;
  if (noted.size > 5000) for (const [key, at] of noted) if (now - at >= NOTE_EVERY_MS) noted.delete(key);
  noted.set(sessionId, now);
  return true;
}
async function noteClaudeUse(client: ReturnType<typeof createBearerUserClient>, resourceUrl: string): Promise<void> {
  try { await client.rpc('eps_note_claude_use', { p_resource: resourceUrl }).abortSignal(AbortSignal.timeout(2000)); } catch { /* guidance only */ }
}

/** Read configuration only. This does not enable OAuth or change the central provider. */
export function readMcpServerEnvironment(env: Record<string, string | undefined> = process.env) {
  const runtime = readRuntimeConfig(env);
  const central = runtime.adapterMode === 'supabase' ? readCentralConfig(env) : undefined;
  const config = readMcpAuthConfig(env, runtime, central?.url ?? '');
  return { runtime, central, config };
}
