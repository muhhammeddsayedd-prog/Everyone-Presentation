import { failure } from '../../../../../lib/http';
import { frameSigninDeps } from '../../../../../lib/frame-signin-deps';
import { handleFrameRedeem } from '../../../../../lib/frame-signin-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** c23: Studio inside Kylon takes its finished sign-in, once (lib/frame-signin-http.ts). */
export async function POST(request: Request) {
  try { return await handleFrameRedeem(request, frameSigninDeps()); } catch (error) { return failure(error); }
}
