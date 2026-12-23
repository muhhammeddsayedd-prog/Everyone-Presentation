import { getCentralClient } from '../../../../lib/central-client';
import { readRuntimeConfig } from '../../../../lib/config';
import { NO_STORE } from '../../../../lib/http';
import { takeNext } from '../../../../lib/auth-next';
import { frameSigninDeps } from '../../../../lib/frame-signin-deps';
import { FRAME_LINK_COOKIE, handleFrameCallback, linkCookie, readCookie } from '../../../../lib/frame-signin-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const config = readRuntimeConfig();
  // c23: a sign-in started in the pop-up for Studio inside Kylon (its link cookie) hands its code to the window and
  // never signs this browser tab in, nor uses the eps_auth_next cookie of a normal sign-in.
  if (config.adapterMode === 'supabase' && readCookie(request, FRAME_LINK_COOKIE) !== null) {
    try { const answer = await handleFrameCallback(request, frameSigninDeps()); if (answer) return answer; }
    catch { return new Response(null, { status: 303, headers: { ...NO_STORE, Location: `${config.baseUrl}/auth/frame/done?outcome=failed`, 'Set-Cookie': linkCookie(null, config.baseUrl.startsWith('https:')) } }); }
  }
  const code = new URL(request.url).searchParams.get('code');
  // Every sign-in (and first sign-up) lands on Home, the Studio dashboard, unless it started from an allowed page
  // (invite, Claude's connection request), which it returns to, also on failure so the person can try again there.
  const next = await takeNext();
  let destination = next ? `${next}${next.includes('?') ? '&' : '?'}auth=failed` : '/home?auth=failed';
  if (config.adapterMode === 'supabase' && code && code.length <= 2048) {
    try { const { error } = await (await getCentralClient(false)).auth.exchangeCodeForSession(code); if (!error) destination = next ?? '/home'; }
    catch { /* Generic sign-in recovery; never expose the callback code/provider body. */ }
  }
  return new Response(null, { status: 303, headers: { ...NO_STORE, Location: `${config.baseUrl}${destination}` } });
}
