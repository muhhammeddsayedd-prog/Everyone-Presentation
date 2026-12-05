import { getCentralClient } from '../../../../lib/central-client';
import { readRuntimeConfig } from '../../../../lib/config';
import { NO_STORE } from '../../../../lib/http';
import { takeNext } from '../../../../lib/auth-next';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const config = readRuntimeConfig();
  const code = new URL(request.url).searchParams.get('code');
  // Every sign-in (and first sign-up) lands on Home, the Studio dashboard.
  let destination = '/home?auth=failed';
  if (config.adapterMode === 'supabase' && code && code.length <= 2048) {
    try { const { error } = await (await getCentralClient(false)).auth.exchangeCodeForSession(code); if (!error) destination = await takeNext() ?? '/home'; }
    catch { /* Generic sign-in recovery; never expose the callback code/provider body. */ }
  }
  return new Response(null, { status: 303, headers: { ...NO_STORE, Location: `${config.baseUrl}${destination}` } });
}
