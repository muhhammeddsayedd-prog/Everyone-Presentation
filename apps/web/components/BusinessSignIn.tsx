'use client';
import { useState, useSyncExternalStore } from 'react';
import { api, errorMessage, mutation } from './api';
import { useEmbedded } from './embedded';
import { FrameSignIn } from './FrameSignIn';
import { SignInStage } from './SignInStage';
import GlareHover from './ui/GlareHover';
import GradientText from './ui/GradientText';

function subscribeToLocationChange(onChange: () => void) {
  window.addEventListener('popstate', onChange);
  return () => window.removeEventListener('popstate', onChange);
}
function callbackFailure() { return new URL(window.location.href).searchParams.get('auth') ?? ''; }
function noServerCallbackFailure() { return ''; }
const CALLBACK_MESSAGES: Record<string, string> = {
  failed: 'Sign-in could not be completed. Continue with Google again in this browser.',
  google_failed: 'Google sign-in isn’t available right now. Try again in a minute, or ask your workspace administrator to check Google sign-in.',
};
/** Google's standard "G" mark for the sign-in button. */
function GoogleMark() {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>;
}

/**
 * Business sign-in on the signed-out stage (AUTH_PAGES_DESIGN.md): Google only. The server returns the central project's own
 * Google authorize URL; the callback sets the session cookies.
 */
export function BusinessSignIn() {
  const [leaving, setLeaving] = useState(false);
  return <SignInStage stateKey="sign-in" labelledBy="session-title" busy={leaving}>
    <GoogleSignInBody onLeaving={setLeaving} />
  </SignInStage>;
}

export const BRAND_GRADIENT = ['#00cd6d', '#b8f2d3', '#ffffff', '#00cd6d'];

/** The sign-in box's contents (title, Google button, status), shared by the app sign-in and Claude's connection page.
 * `next` is an allowlisted same-origin path the callback returns to (lib/auth-next). */
export function GoogleSignInBody({ next, sub = 'Use your everyone.film Google account.', onLeaving }: {
  next?: string; sub?: string; onLeaving?: (leaving: boolean) => void;
}) {
  // React uses the same empty snapshot on the server and during hydration.
  const callbackCode = useSyncExternalStore(subscribeToLocationChange, callbackFailure, noServerCallbackFailure);
  const [leaving, setLeaving] = useState(false);
  const [requestError, setError] = useState<string | null>(null);
  const error = requestError ?? CALLBACK_MESSAGES[callbackCode] ?? '';
  function leave(value: boolean) { setLeaving(value); onLeaving?.(value); }
  async function google() {
    if (leaving) return;
    leave(true); setError('');
    try {
      const { data } = await api<{ url: string }>('/api/auth/google', mutation('POST', next ? { next } : {}));
      if (!data?.url?.startsWith('https://')) throw new Error('Google sign-in could not be started.');
      window.location.assign(data.url);
    } catch (reason) { setError(errorMessage(reason)); leave(false); }
  }
  // c23: inside Kylon's window Google cannot open here; a pop-up signs in instead (pages with `next`, such as Claude's
  // connection page, are never shown in a frame).
  const embedded = useEmbedded();
  const title = <h1 id="session-title" className="si-title">Sign in to <GradientText colors={BRAND_GRADIENT} animationSpeed={6}>Everyone</GradientText> Presentation Studio</h1>;
  if (embedded && !next) return <>{title}<p className="si-sub">{sub}</p><FrameSignIn onLeaving={onLeaving} mark={<GoogleMark />} /></>;
  return <>
    {title}
    <p className="si-sub">{sub}</p>
    {error && <p className="si-error" id="session-error" role="alert">{error}</p>}
    <GlareHover className="si-google-wrap" width="100%" borderRadius="999px" glareColor="#00cd6d" glareOpacity={0.55} glareSize={45}
      blendMode="multiply" rimGlint={false} intro>
      <button className="si-google" type="button" aria-disabled={leaving || undefined} aria-describedby={error ? 'session-error' : undefined}
        onClick={() => void google()}><GoogleMark />{leaving ? 'Opening Google…' : 'Continue with Google'}</button>
    </GlareHover>
    {leaving && <p className="si-status" role="status" aria-live="polite"><span className="si-spin" aria-hidden="true" />Checking your details…</p>}
  </>;
}
