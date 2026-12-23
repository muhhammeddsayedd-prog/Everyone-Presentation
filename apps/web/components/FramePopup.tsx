'use client';
import { useEffect, useState } from 'react';
import { api, errorMessage } from './api';
import { FRAME_MESSAGES } from './embedded';
import { SignInStage } from './SignInStage';

/* c23: the sign-in pop-up opened by Studio inside Kylon (/auth/frame). It takes the window's challenge, starts the
 * hand-over and goes to Google. It accepts the challenge only from Studio's own page that opened it. */
const HANDSHAKE_MS = 10_000;

export function FramePopup() {
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const opener = window.opener as Window | null;
    if (!opener) { const shown = setTimeout(() => setProblem('Open this from Studio inside Kylon: press “Sign in with Google” there.'), 0); return () => clearTimeout(shown); }
    let done = false;
    const timer = setTimeout(() => { if (!done) setProblem('Studio inside Kylon did not answer. Close this window and press “Sign in with Google” again.'); }, HANDSHAKE_MS);
    async function listen(event: MessageEvent) {
      if (done || event.origin !== window.location.origin || event.source !== opener) return;
      const data = event.data as { type?: unknown; challenge?: unknown } | null;
      if (data?.type !== FRAME_MESSAGES.challenge || typeof data.challenge !== 'string') return;
      done = true; clearTimeout(timer); window.removeEventListener('message', listen);
      try {
        const { data: started } = await api<{ url: string }>('/api/auth/frame/start', { method: 'POST', body: JSON.stringify({ challenge: data.challenge }) });
        const url = new URL(started.url);
        if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname))) throw new Error('Google sign-in could not be started.');
        opener!.postMessage({ type: FRAME_MESSAGES.started }, window.location.origin);
        window.location.assign(url.toString());
      } catch (error) { setProblem(errorMessage(error)); }
    }
    window.addEventListener('message', listen);
    opener.postMessage({ type: FRAME_MESSAGES.ready }, window.location.origin);
    return () => { done = true; clearTimeout(timer); window.removeEventListener('message', listen); };
  }, []);
  return <SignInStage stateKey="frame-popup" labelledBy="session-title" busy={!problem}>
    <h1 id="session-title" className="si-title">Signing in to Studio inside Kylon</h1>
    {problem
      ? <><p className="si-error" role="alert">{problem}</p><button className="si-google" type="button" onClick={() => window.close()}>Close this window</button></>
      : <p className="si-status" role="status" aria-live="polite"><span className="si-spin" aria-hidden="true" />Opening Google…</p>}
  </SignInStage>;
}

/** /auth/frame/done: Google is finished. The window takes the sign-in itself; this tells it (when the link still
 * exists) and closes. */
export function FrameDone({ outcome }: { outcome: 'ready' | 'failed' }) {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    try { (window.opener as Window | null)?.postMessage({ type: FRAME_MESSAGES.finished, outcome }, window.location.origin); } catch { /* No link left after Google. */ }
    if (outcome !== 'ready') return;
    const timer = setTimeout(() => { window.close(); setClosed(true); }, 900);
    return () => clearTimeout(timer);
  }, [outcome]);
  return <SignInStage stateKey="frame-done" labelledBy="session-title">
    <h1 id="session-title" className="si-title">{outcome === 'ready' ? 'You’re signed in' : 'Sign-in didn’t finish'}</h1>
    <p className="si-sub">{outcome === 'ready'
      ? (closed ? 'Return to Kylon — Studio opens there in a moment. You can close this window.' : 'Return to Kylon — Studio opens there in a moment.')
      : 'Return to Kylon and press “Try again”.'}</p>
    <button className="si-google" type="button" onClick={() => window.close()}>Close this window</button>
  </SignInStage>;
}
