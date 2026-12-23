import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError } from '@eps/domain';

/** c23 (Studio inside Kylon): the window sign-in hand-over functions (migration 20261223100000). They act as nobody
 * (anon), reach only the row whose key they are given, and only ever see encrypted boxes the web server made. */
export type FrameSigninRedeem =
  | { state: 'ready'; pkce_box: string; code_box: string }
  | { state: 'pending'; expires_at: string }
  | { state: 'failed'; failure: 'cancelled' | 'provider_error' }
  | { state: 'consumed' } | { state: 'expired' } | { state: 'unknown' };

export interface CentralFrameSignin {
  start(handoffKey: string, pkceBox: string): Promise<{ expires_at: string }>;
  deposit(handoffKey: string, outcome: { codeBox: string } | { failure: 'cancelled' | 'provider_error' }): Promise<{ state: 'ready' | 'failed' }>;
  redeem(handoffKey: string): Promise<FrameSigninRedeem>;
}

const KEY = /^[a-f0-9]{64}$/u;
const BOX = /^v1\.[a-z0-9]{1,8}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/u;
const REFUSALS: Record<string, { status: number; message: string; retryable?: boolean }> = {
  INVALID_REQUEST: { status: 400, message: 'Use the supported sign-in request.' },
  FRAME_SIGNIN_BUSY: { status: 429, message: 'Too many sign-ins are waiting. Try again in a minute.', retryable: true },
  FRAME_SIGNIN_CONFLICT: { status: 409, message: 'This sign-in was already used. Start a new one.' },
  FRAME_SIGNIN_UNKNOWN: { status: 404, message: 'This sign-in is unknown. Start a new one.' },
  FRAME_SIGNIN_EXPIRED: { status: 410, message: 'This sign-in took too long. Start a new one.' },
};

function unavailable(): DomainError { return new DomainError('DEPENDENCY_UNAVAILABLE', 'Sign-in inside Kylon is temporarily unavailable. Try again, or open Studio in a new tab.', 503, {}, true); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw unavailable();
  return value as Record<string, unknown>;
}

export function createCentralFrameSignin(client: SupabaseClient): CentralFrameSignin {
  async function call(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    let result: { data: unknown; error: unknown };
    try { result = await client.rpc(name, args); } catch { throw unavailable(); }
    if (result.error) {
      const error = result.error as { code?: unknown; message?: unknown };
      const refusal = error.code === 'P0001' && typeof error.message === 'string' ? REFUSALS[error.message] : undefined;
      if (refusal) throw new DomainError(error.message as string, refusal.message, refusal.status, {}, refusal.retryable ?? false);
      throw unavailable();
    }
    return record(result.data);
  }
  function key(value: string): string { if (!KEY.test(value)) throw new DomainError('INVALID_REQUEST', 'Use the supported sign-in request.', 400); return value; }
  function box(value: string): string { if (!BOX.test(value) || value.length > 6000) throw new DomainError('INVALID_REQUEST', 'Use the supported sign-in request.', 400); return value; }
  return {
    async start(handoffKey, pkceBox) {
      const value = await call('eps_frame_signin_start', { p_handoff_key: key(handoffKey), p_pkce_box: box(pkceBox) });
      if (value.state !== 'pending' || typeof value.expires_at !== 'string') throw unavailable();
      return { expires_at: value.expires_at };
    },
    async deposit(handoffKey, outcome) {
      const args = 'codeBox' in outcome ? { p_handoff_key: key(handoffKey), p_code_box: box(outcome.codeBox), p_failure: null }
        : { p_handoff_key: key(handoffKey), p_code_box: null, p_failure: outcome.failure };
      const value = await call('eps_frame_signin_deposit', args);
      if (value.state !== 'ready' && value.state !== 'failed') throw unavailable();
      return { state: value.state };
    },
    async redeem(handoffKey) {
      const value = await call('eps_frame_signin_redeem', { p_handoff_key: key(handoffKey) });
      switch (value.state) {
        case 'ready':
          if (typeof value.pkce_box !== 'string' || typeof value.code_box !== 'string' || !BOX.test(value.pkce_box) || !BOX.test(value.code_box)) throw unavailable();
          return { state: 'ready', pkce_box: value.pkce_box, code_box: value.code_box };
        case 'pending': return { state: 'pending', expires_at: typeof value.expires_at === 'string' ? value.expires_at : '' };
        case 'failed': return { state: 'failed', failure: value.failure === 'cancelled' ? 'cancelled' : 'provider_error' };
        case 'consumed': case 'expired': case 'unknown': return { state: value.state };
        default: throw unavailable();
      }
    },
  };
}
