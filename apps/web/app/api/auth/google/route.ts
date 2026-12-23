import { DomainError } from '@eps/domain';
import { readCentralConfig } from '../../../../../../packages/central/src/config';
import { getCentralClient } from '../../../../lib/central-client';
import { readRuntimeConfig } from '../../../../lib/config';
import { failure, json, requireSameOrigin } from '../../../../lib/http';
import { startGoogleSignIn } from '../../../../lib/auth-sign-in';
import { rememberNext } from '../../../../lib/auth-next';
import { FRAME_LINK_COOKIE } from '../../../../lib/frame-signin-http';
import { cookies } from 'next/headers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Starts Google sign-in. Called with fetch (not a form post): under the app's no-referrer policy a form
 * post sends `Origin: null`, which the same-origin check rightly refuses. The browser then follows the
 * returned central Supabase authorize URL; the PKCE verifier cookie is set on this response. */
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const config = readRuntimeConfig();
    if (config.adapterMode !== 'supabase') throw new DomainError('ACCESS_DENIED', 'Business sign-in is disabled in fixture mode.', 403);
    // Optional { next: '/invite' }: the callback returns there (fixed allowlist, see lib/auth-next).
    let body: unknown = null;
    try { body = await request.json(); } catch { body = null; }
    await rememberNext(body && typeof body === 'object' ? (body as { next?: unknown }).next : null, config.baseUrl.startsWith('https:'));
    const client = await getCentralClient(false);
    // c23: a normal sign-in started after a pop-up one (Studio inside Kylon) wins: forget the pop-up's link. Through
    // Next's cookie store, which also writes this response's sign-in cookies (a raw header would be rewritten).
    const jar = await cookies();
    if (jar.has(FRAME_LINK_COOKIE)) jar.set(FRAME_LINK_COOKIE, '', { path: '/api/auth', httpOnly: true, sameSite: 'lax', secure: config.baseUrl.startsWith('https:'), maxAge: 0 });
    return json({ url: await startGoogleSignIn(config.baseUrl, readCentralConfig(process.env).url, input => client.auth.signInWithOAuth(input)) });
  } catch (e) { return failure(e); }
}
