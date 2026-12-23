import { cookies } from 'next/headers';
import { createAnonCentralClient, createCentralFrameSignin, isEmbeddedSessionCookie, readCentralConfig } from '@eps/central';
import { DomainError } from '@eps/domain';
import { readRuntimeConfig } from './config';
import { getCentralClient } from './central-client';
import { readEmbedConfig } from './embed-config';
import { exchangePkceCode, parseHandoffKeys } from './frame-handoff';
import type { FrameSigninDeps } from './frame-signin-http';
import { createRateLimiter } from './rate-limit';

/* c23: the real dependencies of the window sign-in routes (lib/frame-signin-http.ts holds the logic and its tests). */
const limits = {
  start: createRateLimiter({ perMinute: 20, label: 'Sign-in inside Kylon (start)' }),
  redeem: createRateLimiter({ perMinute: 240, label: 'Sign-in inside Kylon (check)' }),
  probe: createRateLimiter({ perMinute: 60, label: 'Sign-in inside Kylon (cookie check)' }),
};
/** The caller's network address as Vercel reports it (first x-forwarded-for entry); one shared bucket otherwise. */
function fingerprint(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded && forwarded.length <= 64 ? forwarded : 'unknown';
}

export function frameSigninDeps(): FrameSigninDeps {
  const runtime = readRuntimeConfig();
  if (runtime.adapterMode !== 'supabase') throw new DomainError('EMBED_NOT_ENABLED', 'Signing in inside Kylon needs the central business connection.', 404);
  const central = readCentralConfig(process.env);
  const embed = readEmbedConfig(process.env);
  return {
    config: { enabled: embed.enabled, baseUrl: runtime.baseUrl, centralUrl: central.url, publishableKey: central.publishableKey, keys: parseHandoffKeys(process.env.EPS_FRAME_HANDOFF_KEYS) },
    store: createCentralFrameSignin(createAnonCentralClient(central)),
    limit(bucket, request) { limits[bucket](fingerprint(request)); },
    exchange: (code, verifier) => exchangePkceCode({ centralUrl: central.url, publishableKey: central.publishableKey, code, verifier }),
    async establish(tokens) {
      const client = await getCentralClient(false, { embedded: true });
      const { error } = await client.auth.setSession(tokens);
      if (error) throw new DomainError('FRAME_SIGNIN_FAILED', 'Google sign-in could not be completed. Try again.', 422, { reason: 'session_refused' });
      const cookieBytes = (await cookies()).getAll().filter(cookie => isEmbeddedSessionCookie(cookie.name))
        .reduce((total, cookie) => total + cookie.name.length + cookie.value.length + 1, 0);
      // Chrome keeps about 10 KiB of partitioned cookies per site under each top-level site; report a session close to it.
      if (cookieBytes > 9000) console.warn('EPS frame sign-in', JSON.stringify({ event: 'eps.frame_signin.large_session', cookie_bytes: cookieBytes }));
      return { cookieBytes };
    },
  };
}
