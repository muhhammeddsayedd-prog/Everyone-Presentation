import { failure } from '../../../../../lib/http';
import { frameSigninDeps } from '../../../../../lib/frame-signin-deps';
import { handleFrameStart } from '../../../../../lib/frame-signin-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** c23: the sign-in pop-up starts a hand-over for Studio inside Kylon (lib/frame-signin-http.ts). */
export async function POST(request: Request) {
  try { return await handleFrameStart(request, frameSigninDeps()); } catch (error) { return failure(error); }
}
