'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { currentPageHref, FRAME_MESSAGES, newFrameVerifier } from './embedded';

/* c23: signing in to Studio inside Kylon's window. Google cannot be shown inside a frame, so a pop-up does the Google
 * sign-in and this window then takes the result from the server (lib/frame-signin-http.ts). The session lands in
 * cookies kept only for Studio inside Kylon; the pop-up itself never signs in.
 *
 * Fallback everywhere: "Open in new tab", the normal sign-in. */
type Phase =
  | { kind: 'checking' }
  | { kind: 'ready' }
  | { kind: 'opening' }
  | { kind: 'waiting' }
  | { kind: 'finishing' }
  | { kind: 'problem'; message: string; retry: boolean };

const POLL_FAST_MS = 1500; const POLL_SLOW_MS = 3000; const SLOW_AFTER_MS = 120_000; const GIVE_UP_MS = 600_000;
const HANDSHAKE_MS = 15_000;
const NO_COOKIES = 'This browser does not keep Studio’s sign-in inside Kylon. Open Studio in a new tab to sign in there.';
const UNAVAILABLE = 'Signing in inside Kylon is not available on this site. Open Studio in a new tab to sign in there.';

function messageFor(error: unknown): { message: string; retry: boolean } {
  if (error instanceof ApiError) {
    if (error.code === 'EMBED_NOT_ENABLED' || error.code === 'EMBED_NOT_CONFIGURED') return { message: UNAVAILABLE, retry: false };
    if (error.code === 'FRAME_SIGNIN_EXPIRED') return { message: 'The sign-in took too long. Try again.', retry: true };
    if (['FRAME_SIGNIN_FAILED', 'FRAME_SIGNIN_USED', 'FRAME_SIGNIN_UNKNOWN', 'RATE_LIMITED', 'DEPENDENCY_UNAVAILABLE'].includes(error.code)) return { message: error.message, retry: true };
  }
  return { message: 'Sign-in could not be completed. Try again, or open Studio in a new tab.', retry: true };
}

export function FrameSignIn({ onLeaving, mark }: { onLeaving?: (busy: boolean) => void; mark?: ReactNode }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });
  const pair = useRef<{ verifier: string; challenge: string } | null>(null);
  const run = useRef(0); // each sign-in attempt; an older attempt's timers and messages stop counting
  const popup = useRef<Window | null>(null);
  const pollNow = useRef<(() => void) | null>(null);

  // On arrival: can this browser keep a cookie here? Then prepare the first sign-in secret, so the click opens the
  // pop-up straight away (browsers only allow a pop-up during the click itself).
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        await api('/api/auth/frame/probe', { method: 'POST' });
        const { data } = await api<{ partitioned_cookies: boolean }>('/api/auth/frame/probe');
        if (!live) return;
        if (!data.partitioned_cookies) { setPhase({ kind: 'problem', message: NO_COOKIES, retry: false }); return; }
        pair.current = await newFrameVerifier();
        if (live) setPhase({ kind: 'ready' });
      } catch (error) { if (live) setPhase({ kind: 'problem', ...messageFor(error) }); }
    })();
    return () => { live = false; run.current += 1; };
  }, []);

  useEffect(() => { onLeaving?.(phase.kind === 'opening' || phase.kind === 'waiting' || phase.kind === 'finishing'); }, [phase.kind, onLeaving]);

  // Coming back to this window (after Google in the pop-up) checks at once instead of waiting for the next poll.
  useEffect(() => {
    const check = () => { if (document.visibilityState === 'visible') pollNow.current?.(); };
    window.addEventListener('focus', check); document.addEventListener('visibilitychange', check);
    return () => { window.removeEventListener('focus', check); document.removeEventListener('visibilitychange', check); };
  }, []);

  async function prepareAgain() {
    pair.current = null;
    try { pair.current = await newFrameVerifier(); } catch { /* Shown as an error on the next click. */ }
  }

  function fail(attempt: number, error: unknown) {
    if (run.current !== attempt) return;
    run.current += 1; pollNow.current = null;
    setPhase({ kind: 'problem', ...messageFor(error) });
    void prepareAgain();
  }

  function poll(attempt: number, verifier: string, since: number) {
    let timer: ReturnType<typeof setTimeout> | null = null; let inFlight = false;
    const tick = async () => {
      if (run.current !== attempt || inFlight) return;
      if (timer) { clearTimeout(timer); timer = null; }
      if (Date.now() - since > GIVE_UP_MS) { fail(attempt, new ApiError(410, 'FRAME_SIGNIN_EXPIRED', 'Expired')); return; }
      inFlight = true;
      try {
        const { data } = await api<{ status: 'pending' | 'signed_in' }>('/api/auth/frame/redeem', { method: 'POST', body: JSON.stringify({ verifier }) });
        if (run.current !== attempt) return;
        if (data.status === 'signed_in') {
          run.current += 1; pollNow.current = null; setPhase({ kind: 'finishing' });
          try { popup.current?.close(); } catch { /* Google's pages may cut the link to the pop-up. */ }
          // Reload this window: every screen now reads with the new session.
          window.location.reload();
          return;
        }
      } catch (error) { inFlight = false; fail(attempt, error); return; }
      inFlight = false;
      timer = setTimeout(() => void tick(), Date.now() - since > SLOW_AFTER_MS ? POLL_SLOW_MS : POLL_FAST_MS);
    };
    pollNow.current = () => void tick();
    void tick();
  }

  function signIn() {
    const prepared = pair.current;
    if (!prepared || phase.kind === 'opening' || phase.kind === 'waiting' || phase.kind === 'finishing') return;
    const attempt = ++run.current;
    // Synchronously within the click. Not noopener: the pop-up needs this window to receive the challenge.
    const opened = window.open('/auth/frame', 'eps-frame-signin', 'popup,width=520,height=700');
    if (!opened) { run.current += 1; setPhase({ kind: 'problem', message: 'The sign-in window was blocked. Allow pop-ups for Kylon, then try again — or open Studio in a new tab.', retry: true }); return; }
    popup.current = opened; setPhase({ kind: 'opening' });
    let started = false;
    const handshake = setTimeout(() => {
      if (!started) { window.removeEventListener('message', listen); fail(attempt, new ApiError(408, 'FRAME_SIGNIN_FAILED', 'The sign-in window did not answer. Try again.')); }
    }, HANDSHAKE_MS);
    function listen(event: MessageEvent) {
      if (run.current !== attempt) { window.removeEventListener('message', listen); return; }
      // Only Studio's own pop-up, opened just now by this window.
      if (event.origin !== window.location.origin || event.source !== opened) return;
      const type = (event.data as { type?: unknown } | null)?.type;
      if (type === FRAME_MESSAGES.ready && !started) opened!.postMessage({ type: FRAME_MESSAGES.challenge, challenge: prepared!.challenge }, window.location.origin);
      else if (type === FRAME_MESSAGES.started && !started) {
        started = true; clearTimeout(handshake);
        setPhase({ kind: 'waiting' }); poll(attempt, prepared!.verifier, Date.now());
      } else if (type === FRAME_MESSAGES.finished) { pollNow.current?.(); window.removeEventListener('message', listen); }
    }
    window.addEventListener('message', listen);
  }

  function cancel() {
    run.current += 1; pollNow.current = null;
    try { popup.current?.close(); } catch { /* ignore */ }
    setPhase({ kind: 'ready' }); void prepareAgain();
  }

  const busy = phase.kind === 'opening' || phase.kind === 'waiting' || phase.kind === 'finishing';
  return <div className="si-frame" data-frame-phase={phase.kind}>
    {phase.kind === 'problem' && <p className="si-error" id="session-error" role="alert">{phase.message}</p>}
    {phase.kind !== 'problem' || phase.retry
      ? <button className="si-google" type="button" aria-disabled={busy || phase.kind === 'checking' || undefined}
          aria-describedby={phase.kind === 'problem' ? 'session-error' : undefined} onClick={signIn}>
          {mark}{phase.kind === 'checking' ? 'Getting ready…' : busy ? 'Signing in…' : phase.kind === 'problem' ? 'Try again' : 'Sign in with Google'}
        </button>
      : null}
    {(phase.kind === 'opening' || phase.kind === 'waiting') && <p className="si-status" role="status" aria-live="polite">
      <span className="si-spin" aria-hidden="true" />{phase.kind === 'opening' ? 'Opening the sign-in window…' : 'Finish signing in with Google in the window that opened.'}
      {' '}<button type="button" className="si-link" onClick={cancel}>Cancel</button></p>}
    {phase.kind === 'finishing' && <p className="si-status" role="status" aria-live="polite"><span className="si-spin" aria-hidden="true" />Signed in. Opening Studio…</p>}
    <p className="si-sub si-frame-alt">Or <a className="si-link" href={currentPageHref()} target="_blank" rel="noopener noreferrer">open Studio in a new tab</a>.</p>
  </div>;
}
