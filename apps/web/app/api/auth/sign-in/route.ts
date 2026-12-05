import { DomainError } from '@eps/domain';
import { getCentralClient } from '../../../../lib/central-client';
import { readRuntimeConfig } from '../../../../lib/config';
import { failure, json, readJson, requireSameOrigin } from '../../../../lib/http';
import { requestBusinessSignIn } from '../../../../lib/auth-sign-in';
import { rememberNext } from '../../../../lib/auth-next';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const config = readRuntimeConfig();
    if (config.adapterMode !== 'supabase') throw new DomainError('ACCESS_DENIED', 'Business sign-in is disabled in fixture mode.', 403);
    // Optional `next` ('/invite' only) is remembered for the callback and never reaches Auth.
    const input = await readJson(request);
    let body: unknown = input;
    if (input && typeof input === 'object' && !Array.isArray(input) && Object.hasOwn(input, 'next')) {
      const { next, ...rest } = input as Record<string, unknown>; body = rest;
      await rememberNext(next, config.baseUrl.startsWith('https:'));
    }
    return json(await requestBusinessSignIn(body, config.baseUrl,
      async input => (await getCentralClient(false)).auth.signInWithOtp(input)));
  } catch (e) { return failure(e); }
}
