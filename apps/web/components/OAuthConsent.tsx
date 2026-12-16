'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { parseOAuthConsentEnvelope, type OAuthConsentView } from '../lib/oauth-consent-contract';
import { BRAND_GRADIENT, GoogleSignInBody } from './BusinessSignIn';
import { Icon } from './Icon';
import { SignInStage } from './SignInStage';
import GlareHover from './ui/GlareHover';
import GradientText from './ui/GradientText';
import { ClaudeMark } from './claude/ClaudeMark';

class ConsentRequestError extends Error {
  constructor(readonly status: number, readonly code: string) { super('The authorization request could not be completed.'); }
}
async function send(path: string, value: Record<string, unknown>, signal?: AbortSignal): Promise<OAuthConsentView> {
  const requestId = crypto.randomUUID();
  const response = await fetch(path, { method: 'POST', cache: 'no-store', signal, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...value, request_id: requestId }) });
  const text = await response.text();
  if (text.length > 8192) throw new Error('The authorization response could not be verified.');
  let result: unknown;
  try { result = JSON.parse(text); } catch { throw new Error('The authorization response could not be verified.'); }
  if (!response.ok) {
    const error = result && typeof result === 'object' && 'error' in result ? (result as { error?: { code?: unknown } }).error : undefined;
    throw new ConsentRequestError(response.status, typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED');
  }
  return parseOAuthConsentEnvelope(result, requestId);
}
function message(error: unknown) {
  if (error instanceof ConsentRequestError && error.code === 'OAUTH_PROVIDER_RESPONSE_INVALID') return 'This connection request could not be verified. Return to Claude and start the connection again.';
  if (error instanceof ConsentRequestError && error.code === 'OAUTH_AUTHORIZATION_IN_PROGRESS') return 'This connection request is already being checked. Wait a moment, then check its status.';
  if (error instanceof ConsentRequestError && error.code === 'STUDIO_ACCESS_REQUIRED') return 'Your Everyone account has no Presentation Studio access yet. Ask a Studio administrator to add you, then connect again.';
  if (error instanceof ConsentRequestError && error.code === 'OAUTH_AUTHORIZATION_PROCESSED') return 'This connection request has already been used. Return to Claude and connect again.';
  return 'The connection could not be checked. Check its status, or start the connection again from Claude.';
}
/** "Everyone Presentation Studio (staging) — Claude" → "Claude"; any other registered name is shown as it is. */
function clientLabel(name: string) {
  const short = name.split('—').pop()?.trim().replace(/\s*\(.*\)$/u, '') ?? '';
  return short.length > 0 && short.length <= 40 ? short : name.trim();
}

/** Public client IDs (docs/CLAUDE_CONNECTOR_SETUP.md); every connection is approved on this one page. */
const CONNECTOR_SITES = [
  { label: 'Production', id: 'b5c75c25-bda1-41a4-a0bd-d4d139e26931' },
  { label: 'Staging', id: '423a9ddf-46a7-4915-a3c8-6be5d8eaf966' },
  { label: 'Slides', id: 'f35e9c7f-1521-49da-b76c-11a04f6ec130' },
] as const;

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return <button type="button" className="si-copy" aria-label={label} onClick={() => {
    void navigator.clipboard?.writeText(value).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }).catch(() => undefined);
  }}><Icon name={copied ? 'check' : 'copy'} /><span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span></button>;
}

/** Claude's connection page (Supabase's OAuth consent URL), on the same signed-out stage as the app sign-in: Google
 * sign-in that returns here, then one approval. Every state stays in the one box, so the dots keep running. */
// A failed Google return (?auth=failed) is announced by GoogleSignInBody's own alert.
export function OAuthConsent({ authorizationId }: { authorizationId: string | null; callbackFailed?: boolean }) {
  const [view, setView] = useState<OAuthConsentView | null>(null);
  const [loading, setLoading] = useState(Boolean(authorizationId));
  const [signedOut, setSignedOut] = useState(false);
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [returning, setReturning] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [unbound, setUnbound] = useState(false);
  const sequence = useRef(0);
  const apply = useCallback((data: OAuthConsentView) => {
    if (data.state === 'redirect') { setReturning(true); window.location.assign(data.redirect_url); return; }
    setView(data); setSignedOut(false);
    if (data.state === 'uncertain') setUncertain(true);
  }, []);
  const inspect = useCallback(async (signal?: AbortSignal) => {
    if (!authorizationId) return;
    const current = ++sequence.current;
    try {
      const data = await send('/api/oauth/authorization', { authorization_id: authorizationId, action: 'details' }, signal);
      if (!signal?.aborted && current === sequence.current) apply(data);
    } catch (reason) {
      if (signal?.aborted || current !== sequence.current) return;
      if (reason instanceof ConsentRequestError && reason.status === 401) setSignedOut(true);
      else if (reason instanceof ConsentRequestError && reason.code === 'OAUTH_AUTHORIZATION_NOT_CONSENTABLE') setUnbound(true);
      else setError(message(reason));
    } finally { if (!signal?.aborted && current === sequence.current) setLoading(false); }
  }, [authorizationId, apply]);
  useEffect(() => {
    if (!authorizationId) return;
    const controller = new AbortController();
    // A discarded Strict Mode mount must not send a second provider authorization read.
    queueMicrotask(() => { if (!controller.signal.aborted) void inspect(controller.signal); });
    return () => controller.abort();
  }, [authorizationId, inspect]);
  async function decide(action: 'approve' | 'deny') {
    if (!authorizationId || busy || uncertain) return;
    setBusy(action); setError('');
    try { apply(await send('/api/oauth/authorization', { authorization_id: authorizationId, action })); }
    catch (reason) {
      if (reason instanceof ConsentRequestError && reason.status === 401) setSignedOut(true);
      else { setUncertain(true); setError('Your answer may already have been received. Check the status instead of answering again.'); }
    } finally { setBusy(null); }
  }

  const consent = view?.state === 'consent' ? view : null;
  const client = consent ? clientLabel(consent.client.name) : 'Claude';
  const stateKey = !authorizationId ? 'missing' : unbound && !loading ? 'unbound' : returning ? 'returning' : loading ? 'loading' : signedOut ? 'sign-in' : consent ? 'consent' : 'status';
  const retry = Boolean(authorizationId && !loading && !busy && !signedOut && !returning && (uncertain || error));

  return <SignInStage stateKey={stateKey} labelledBy="session-title" busy={Boolean(busy) || loading || leaving || returning}>
    {stateKey === 'unbound' ? <>
      <p className="si-kicker"><ClaudeMark size={16} />Connect Claude</p>
      <h1 id="session-title" className="si-title si-title-sm">Add the <GradientText colors={BRAND_GRADIENT} animationSpeed={6}>Client ID</GradientText> in Claude</h1>
      <p className="si-sub">This connector was added without the Studio’s OAuth Client ID, so the Studio can’t approve it.</p>
      <ol className="si-steps">
        <li>In Claude, open <strong>Settings → Connectors</strong> and remove this connector.</li>
        <li>Add it again: paste the URL, open <strong>Advanced settings</strong> and paste the Client ID for that site.</li>
        <li>Choose <strong>Connect</strong>.</li>
      </ol>
      <ul className="si-ids" aria-label="Client ID for each site">
        {CONNECTOR_SITES.map(site => <li key={site.id}><span><small>{site.label}</small><code>{site.id}</code></span><CopyButton value={site.id} label={`Copy the ${site.label} Client ID`} /></li>)}
      </ul>
    </> : stateKey === 'sign-in' ? <>
      <p className="si-kicker"><ClaudeMark size={16} />Connect Claude</p>
      <GoogleSignInBody next={`/oauth/consent?authorization_id=${authorizationId}`} onLeaving={setLeaving}
        sub="Continue with your everyone.film Google account to connect Claude." />
    </> : stateKey === 'consent' && consent ? <>
      <p className="si-kicker"><Icon name="link" />Connect {client}</p>
      <h1 id="session-title" className="si-title si-title-sm">Let <GradientText colors={BRAND_GRADIENT} animationSpeed={6}>{client}</GradientText> work in your Studio</h1>
      <p className="si-account"><span className="si-avatar" aria-hidden="true">{(consent.account_email ?? '?').charAt(0).toUpperCase()}</span>
        <span><small>Signed in as</small><strong dir="auto">{consent.account_email ?? 'your Everyone account'}</strong></span></p>
      <ul className="si-perms" aria-label="What this connection can do">
        <li><Icon name="check" />Reads and changes only the projects, cast and presentations you can already open.</li>
        <li><Icon name="check" />Every action follows your own Studio permissions.</li>
        {consent.scopes.length === 2 && <li><Icon name="check" />Stays connected until you disconnect it in Claude or sign out.</li>}
      </ul>
      {!uncertain && <div className="si-actions">
        <GlareHover className="si-google-wrap" width="100%" borderRadius="999px" glareColor="#00cd6d" glareOpacity={0.55} glareSize={45}
          blendMode="multiply" rimGlint={false} intro>
          <button type="button" className="si-google" aria-disabled={busy ? true : undefined} onClick={() => void decide('approve')}>
            {busy === 'approve' ? 'Connecting…' : 'Approve connection'}</button>
        </GlareHover>
        <button type="button" className="si-ghost" aria-disabled={busy ? true : undefined} onClick={() => void decide('deny')}>
          {busy === 'deny' ? 'Cancelling…' : 'Deny connection'}</button>
      </div>}
      <p className="si-note">Requested by <span dir="auto">{consent.client.name}</span></p>
    </> : <>
      <p className="si-kicker"><ClaudeMark size={16} />Connect Claude</p>
      <h1 id="session-title" className="si-title si-title-sm">{stateKey === 'returning'
        ? <>Returning to <GradientText colors={BRAND_GRADIENT} animationSpeed={6}>Claude</GradientText></>
        : <>Connect to <GradientText colors={BRAND_GRADIENT} animationSpeed={6}>Everyone</GradientText></>}</h1>
      {stateKey === 'missing' && <p className="si-error" role="alert">This connection request is unavailable. Return to Claude and start the connection again.</p>}
      {stateKey === 'loading' && <p className="si-status" role="status"><span className="si-spin" aria-hidden="true" />Checking the connection request…</p>}
      {stateKey === 'returning' && <p className="si-status" role="status"><span className="si-spin" aria-hidden="true" />You can close this tab if Claude doesn’t open.</p>}
    </>}
    {!['sign-in', 'missing', 'unbound'].includes(stateKey) && uncertain && <p className="si-sub" role="status">Your answer couldn’t be confirmed. Check the status; this page won’t send it twice.</p>}
    {!['sign-in', 'missing', 'unbound'].includes(stateKey) && error && <p className="si-error" role="alert">{error}</p>}
    {retry && <button type="button" className="si-ghost" onClick={() => { setLoading(true); setError(''); void inspect(); }}>Check authorization status</button>}
  </SignInStage>;
}
