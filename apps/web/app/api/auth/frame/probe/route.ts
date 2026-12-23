import { failure } from '../../../../../lib/http';
import { frameSigninDeps } from '../../../../../lib/frame-signin-deps';
import { handleFrameProbe } from '../../../../../lib/frame-signin-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** c23: can this browser keep Studio's cookies inside Kylon? POST sets a short test cookie, GET reads it back. */
export async function POST(request: Request) {
  try { return handleFrameProbe(request, frameSigninDeps()); } catch (error) { return failure(error); }
}
export async function GET(request: Request) {
  try { return handleFrameProbe(request, frameSigninDeps()); } catch (error) { return failure(error); }
}
