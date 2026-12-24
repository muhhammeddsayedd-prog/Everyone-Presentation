'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { InvitationAccepted as ProjectAccepted, InvitationPreview as ProjectPreview } from '../../../../packages/domain/src/members-types';
import type { ScopeInvitationAccepted, ScopeInvitationPreview } from '../../../../packages/domain/src/access-scopes';
import { openSharedPresentation } from './SharedPresentations';
import { api, ApiError, errorMessage, mutation } from '../api';
import { Icon } from '../Icon';
import { ROLE_HINT, ROLE_LABEL, formatDay } from './member-format';

/* The invite accept page (/invite/{token}). The token is moved out of the address bar on first load (history.replaceState
   to /invite) and kept in this browser's storage, so sign-in can return here without the token in any URL; it is
   cleared once the invitation is accepted. Lookup sends it only in the X-Invite-Token header, accept in the JSON body. */
const STORAGE_KEY = 'eps.invite.token';
const TOKEN = /^[A-Za-z0-9_-]{43}$/u;
/** One link format for a project, a folder or one presentation (m69g). */
type InvitationPreview = ProjectPreview | ScopeInvitationPreview;
type InvitationAccepted = ProjectAccepted | ScopeInvitationAccepted;
const targetName = (preview: InvitationPreview) => 'scope' in preview ? preview.scope.name : preview.project.name;

function storeToken(token: string) {
  for (const store of [sessionStorage, localStorage]) { try { store.setItem(STORAGE_KEY, token); } catch { /* storage may be blocked */ } }
}
function readToken(): string | null {
  for (const store of [sessionStorage, localStorage]) { try { const value = store.getItem(STORAGE_KEY); if (value && TOKEN.test(value)) return value; } catch { /* blocked */ } }
  return null;
}
export function clearInviteToken() { for (const store of [sessionStorage, localStorage]) { try { store.removeItem(STORAGE_KEY); } catch { /* blocked */ } } }

type State = { kind: 'loading' } | { kind: 'missing' } | { kind: 'error'; message: string } | { kind: 'ready'; preview: InvitationPreview } | { kind: 'accepted'; accepted: InvitationAccepted };

export function InviteAccept({ entryToken }: { entryToken?: string }) {
  const token = useRef<string | null>(null);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [busy, setBusy] = useState<'' | 'google' | 'email' | 'accept'>('');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const fromUrl = entryToken && TOKEN.test(entryToken) ? entryToken : null;
    if (fromUrl) { storeToken(fromUrl); window.history.replaceState(null, '', '/invite'); }
    const value = fromUrl ?? readToken();
    token.current = value;
    let current = true;
    const read = value ? api<InvitationPreview>('/api/v1/invitations/lookup', { headers: { 'X-Invite-Token': value } }).then(result => ({ kind: 'ready', preview: result.data }) as State)
      : Promise.resolve({ kind: 'missing' } as State);
    read.then(next => { if (current) setState(next); }).catch(reason => { if (current) setState({ kind: 'error', message: errorMessage(reason) }); });
    return () => { current = false; };
  }, [entryToken]);

  async function google() {
    setBusy('google'); setNotice('');
    try {
      const { data } = await api<{ url: string }>('/api/auth/google', mutation('POST', { next: '/invite' }));
      if (!data?.url?.startsWith('https://')) throw new Error('Google sign-in could not be started.');
      window.location.assign(data.url);
    } catch (reason) { setNotice(errorMessage(reason)); setBusy(''); }
  }
  async function emailLink(event: FormEvent) {
    event.preventDefault(); setBusy('email'); setNotice('');
    try { await api('/api/auth/sign-in', mutation('POST', { email: email.trim(), next: '/invite' })); setSent(true); }
    catch (reason) { setNotice(errorMessage(reason)); }
    finally { setBusy(''); }
  }
  async function accept() {
    const value = token.current; if (!value) return; setBusy('accept'); setNotice('');
    try {
      const accepted = (await api<InvitationAccepted>('/api/v1/invitations/accept', mutation('POST', { token: value }))).data;
      clearInviteToken(); setState({ kind: 'accepted', accepted });
    } catch (reason) {
      setNotice(reason instanceof ApiError && reason.code === 'INVITATION_EMAIL_MISMATCH'
        ? `${reason.message} You are signed in with a different account: sign out, then sign in with the invited address.` : errorMessage(reason));
    } finally { setBusy(''); }
  }

  return <main className="invite-page" id="main-content">
    <div className="invite-card" aria-live="polite">
      <p className="invite-brand"><img className="invite-logo" src="/brand/everyone-wordmark-black.png" alt="everyone." width={800} height={143} /><span>Presentation Studio</span></p>
      {state.kind === 'loading' && <p className="muted" role="status">Opening your invitation…</p>}
      {state.kind === 'missing' && <><h1>No invitation here</h1><p>Open the invite link you were sent. If it does not work, ask the person who invited you for a new one.</p></>}
      {state.kind === 'error' && <><h1>This invitation can’t be opened</h1><p role="alert">{state.message}</p></>}
      {state.kind === 'accepted' && <Accepted accepted={state.accepted} />}
      {state.kind === 'ready' && <InvitationDetails preview={state.preview}>
        {state.preview.status !== 'pending' ? <p className="invite-status" role="alert">{state.preview.status === 'accepted' ? 'This invitation was already used.' : state.preview.status === 'revoked' ? 'This invitation was withdrawn.' : 'This invitation link has expired.'} Ask {state.preview.inviter_name} for a new one.</p>
          : state.preview.signed_in ? <>
            {state.preview.email_matches === false && <p className="invite-status" role="alert">You are signed in with a different account. This invitation is for {state.preview.email_hint}. Sign out, then sign in with that address.</p>}
            <button type="button" className="button button-primary invite-accept" disabled={busy !== '' || state.preview.email_matches === false} onClick={() => void accept()}>{busy === 'accept' ? 'Joining…' : 'Accept invitation'}</button>
          </> : <div className="invite-sign-in">
            <p className="small muted">Sign in with {state.preview.email_hint} to accept.</p>
            <button type="button" className="button button-primary" disabled={busy !== ''} onClick={() => void google()}>{busy === 'google' ? 'Opening Google…' : 'Continue with Google'}</button>
            {sent ? <p role="status">Check your inbox: we sent a sign-in link to {email.trim()}. Open it in this browser to come back here.</p>
              : <form className="invite-email" onSubmit={emailLink}><label className="field"><span>Or get a sign-in link by email</span>
                <input type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required placeholder="you@example.com" disabled={busy !== ''} /></label>
                <button type="submit" className="button" disabled={busy !== '' || !email.trim()}>{busy === 'email' ? 'Sending…' : 'Email me a sign-in link'}</button></form>}
          </div>}
      </InvitationDetails>}
      {notice && <p className="invite-status" role="alert">{notice}</p>}
    </div>
  </main>;
}

function Accepted({ accepted }: { accepted: InvitationAccepted }) {
  const [error, setError] = useState(''); const [opening, setOpening] = useState(false);
  const until = accepted.expires_at ? ` until ${formatDay(accepted.expires_at)}` : '';
  if (!('scope' in accepted)) return <><h1>You’re in</h1><p>You now have access to the project as {ROLE_LABEL[accepted.role].toLowerCase()}{until}.</p>
    <a className="button button-primary" href={`/projects/${encodeURIComponent(accepted.project_id)}`}>Open the project<Icon name="arrow" /></a></>;
  if (accepted.scope.type === 'folder') return <><h1>You’re in</h1><p>You now have access to the folder <span dir="auto">{accepted.scope.name}</span> and every workspace in it as {ROLE_LABEL[accepted.role].toLowerCase()}{until}.</p>
    <a className="button button-primary" href={`/projects?group=${encodeURIComponent(accepted.scope.id)}`}>Open the folder<Icon name="arrow" /></a></>;
  const scope = accepted.scope;
  return <><h1>You’re in</h1><p>You can now view <span dir="auto">{scope.name}</span> and leave comments{until}.</p>
    <button type="button" className="button button-primary" disabled={opening} onClick={() => { setOpening(true); setError('');
      openSharedPresentation(scope.id).catch(reason => { setError(errorMessage(reason)); setOpening(false); }); }}>{opening ? 'Opening…' : 'Open the presentation'}<Icon name="arrow" /></button>
    {error && <p className="invite-status" role="alert">{error}</p>}</>;
}

function InvitationDetails({ preview, children }: { preview: InvitationPreview; children: ReactNode }) {
  const presentation = 'scope' in preview && preview.scope.type === 'presentation';
  return <>
    <h1>{preview.inviter_name} invited you to {'scope' in preview && preview.scope.type === 'folder' ? 'the folder ' : ''}<span dir="auto">{targetName(preview)}</span></h1>
    <dl className="invite-facts">
      <div><dt>{presentation ? 'Access' : 'Role'}</dt><dd>{presentation ? <>View and comment <span className="small muted">This presentation only.</span></>
        : <>{ROLE_LABEL[preview.role]} <span className="small muted">{ROLE_HINT[preview.role]}</span></>}</dd></div>
      <div><dt>{presentation ? 'Access ends' : 'Access'}</dt><dd>{preview.access_expires_at ? `Until ${formatDay(preview.access_expires_at)}` : 'Does not end'}</dd></div>
      <div><dt>Joining as</dt><dd>{preview.label === 'team' ? 'Team' : 'Guest'} · {preview.email_hint}</dd></div>
      <div><dt>Link valid until</dt><dd>{formatDay(preview.invite_expires_at)}</dd></div>
    </dl>
    {preview.message && <blockquote className="invite-message" dir="auto">{preview.message}</blockquote>}
    {children}
  </>;
}
