'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import type { MemberRole } from '../../../../packages/domain/src/members-types';
import type { GrantScopeType, InviteScopes } from '../../../../packages/domain/src/access-scopes';
import { api, ApiError, errorMessage, mutation } from '../api';
import { Icon } from '../Icon';
import { DURATIONS, ROLE_HINT, ROLE_LABEL, accessEnd, copyText, formatDay, looksLikeEmail, splitEmails, type Duration } from './member-format';

/** A project, folder or presentation invite link: the fields the copy row shows. */
type AnyLink = { invitation: { label: 'team' | 'guest'; role: MemberRole; access_expires_at: string | null }; invite_url: string };
type Result = { email: string; link?: AnyLink; error?: string };
/** Where the invitation gives access (m69g): the project's folder, this workspace, or one presentation (view and comment only). */
export type InviteTarget = { type: 'workspace'; id: string; name?: string } | { type: GrantScopeType; id: string; name: string };
const encode = encodeURIComponent;
function endpoint(target: InviteTarget) {
  return target.type === 'workspace' ? `/api/v1/projects/${encode(target.id)}/invitations`
    : target.type === 'folder' ? `/api/v1/folders/${encode(target.id)}/invitations` : `/api/v1/presentation-series/${encode(target.id)}/invitations`;
}
const SCOPE_HINT = { folder: 'Every workspace in this folder, now and later, and their presentations.', workspace: 'This project and its casting workspace.',
  presentation: 'View and comment on this presentation only. No workspace, library or settings.' } as const;

/** One copy-once invite link: visible now, gone once the form closes (only its digest is stored). */
export function InviteLinkRow({ email, link, onCopied }: { email: string; link: AnyLink; onCopied?: () => void }) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  return <li className="invite-link-row" data-invite-email={email}>
    <div className="invite-link-who"><strong>{email}</strong>
      <span className={`badge ${link.invitation.label === 'team' ? 'badge-ok' : 'badge-outline'}`}>{link.invitation.label === 'team' ? 'Team' : 'Guest'}</span>
      <span className="small muted">{ROLE_LABEL[link.invitation.role]} · access {link.invitation.access_expires_at ? `until ${formatDay(link.invitation.access_expires_at)}` : 'never ends'}</span></div>
    <div className="invite-link-copy">
      <input className="invite-link-url" readOnly value={link.invite_url} aria-label={`Invite link for ${email}`} onFocus={event => event.currentTarget.select()} />
      <button type="button" className="button button-small button-primary" onClick={async () => { const ok = await copyText(link.invite_url); setCopied(ok ? 'copied' : 'failed'); if (ok) onCopied?.(); }}>
        <Icon name={copied === 'copied' ? 'check' : 'copy'} />{copied === 'copied' ? 'Copied' : 'Copy link'}</button>
    </div>
    {copied === 'failed' && <p className="small muted" role="status">Your browser blocked copying. Select the link and copy it.</p>}
  </li>;
}

/** Invite people to a project by email: role, how long access lasts and an optional note. The app sends no email; each
 * invitee gets a single-use link to copy (shown once, valid 14 days). */
/** From a project the form offers its folder, the workspace or one presentation; `scope` fixes the target instead (a folder's own dialog). */
export function InviteForm({ projectId, scope, onInvited, onClose }: { projectId?: string; scope?: InviteTarget; onInvited?: () => void; onClose?: () => void }) {
  const ids = useId();
  const [options, setOptions] = useState<InviteScopes | null>(null);
  const [target, setTarget] = useState<InviteTarget>(scope ?? { type: 'workspace', id: projectId ?? '' });
  useEffect(() => {
    if (scope || !projectId) return;
    let current = true;
    // Before m69g (or when the scopes cannot be read) the form invites to the workspace only, as before.
    api<InviteScopes>(`/api/v1/projects/${encode(projectId)}/invite-scopes`).then(result => { if (current) setOptions(result.data); }).catch(() => undefined);
    return () => { current = false; };
  }, [projectId, scope]);
  const presentations = options?.presentations.filter(item => item.can_invite) ?? [];
  const folder = options?.folder?.can_invite ? options.folder : null;
  const viewOnly = target.type === 'presentation';
  const [emails, setEmails] = useState('');
  const [role, setRole] = useState<MemberRole>('editor');
  const [duration, setDuration] = useState<Duration>('30');
  const [customDate, setCustomDate] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<Result[]>([]);
  const list = splitEmails(emails);
  const invalid = list.filter(item => !looksLikeEmail(item));

  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return; setError('');
    if (list.length === 0) { setError('Enter at least one email address.'); return; }
    if (invalid.length) { setError(`Check ${invalid.length === 1 ? 'this address' : 'these addresses'}: ${invalid.join(', ')}`); return; }
    if (list.length > 20) { setError('Invite at most 20 people at a time.'); return; }
    let end: string | null;
    try { end = accessEnd(duration, customDate); } catch (reason) { setError(errorMessage(reason)); return; }
    setBusy(true);
    const next: Result[] = [];
    for (const email of list) {
      try {
        const body = { email, role: viewOnly ? 'viewer' : role, access_expires_at: end, ...(message.trim() ? { message: message.trim() } : {}) };
        next.push({ email, link: (await api<AnyLink>(endpoint(target), mutation('POST', body))).data });
      } catch (reason) {
        next.push({ email, error: reason instanceof ApiError && reason.code === 'ALREADY_MEMBER' ? 'Already has access. Change their role or end date in Members.' : errorMessage(reason) });
      }
    }
    setResults(next); setBusy(false);
    if (next.some(item => item.link)) { setEmails(next.filter(item => item.error).map(item => item.email).join('\n')); onInvited?.(); }
  }

  return <div className="invite-form-wrap">
    {results.length > 0 && <section className="invite-results" aria-labelledby={`${ids}-results`}>
      <h3 id={`${ids}-results`}>Invite links</h3>
      <p className="small muted"><Icon name="lock" />Each link works once and expires in 14 days. Copy it now: it is not shown again. The app does not send email.</p>
      <ul className="invite-link-list">{results.map(item => item.link ? <InviteLinkRow key={item.email} email={item.email} link={item.link} />
        : <li key={item.email} className="invite-link-row invite-link-failed" role="alert"><strong>{item.email}</strong><span className="small">{item.error}</span></li>)}</ul>
    </section>}
    <form className="invite-form" onSubmit={submit} aria-labelledby={`${ids}-title`} noValidate>
      <h3 id={`${ids}-title`}>{scope && scope.type !== 'workspace' ? <>Invite people to <span dir="auto">{scope.name}</span></> : 'Invite people'}</h3>
      {!scope && (folder || presentations.length > 0) && <fieldset className="field invite-scope"><legend>Give access to</legend>
        {folder && <label className="invite-choice"><input type="radio" name={`${ids}-scope`} checked={target.type === 'folder'} disabled={busy}
          onChange={() => setTarget({ type: 'folder', id: folder.id, name: folder.name })} />
          <span><strong><Icon name="layers" />Folder <span dir="auto">{folder.name}</span></strong><small className="muted">{SCOPE_HINT.folder}</small></span></label>}
        {options?.workspace.can_invite !== false && <label className="invite-choice"><input type="radio" name={`${ids}-scope`} checked={target.type === 'workspace'} disabled={busy}
          onChange={() => setTarget({ type: 'workspace', id: projectId ?? '' })} />
          <span><strong><Icon name="projects" />This workspace</strong><small className="muted">{SCOPE_HINT.workspace}</small></span></label>}
        {presentations.length > 0 && <label className="invite-choice"><input type="radio" name={`${ids}-scope`} checked={target.type === 'presentation'} disabled={busy}
          onChange={() => setTarget({ type: 'presentation', id: presentations[0].id, name: presentations[0].title })} />
          <span><strong><Icon name="slides" />One presentation</strong><small className="muted">{SCOPE_HINT.presentation}</small></span></label>}
        {target.type === 'presentation' && presentations.length > 1 && <label className="field"><span>Presentation</span>
          <select value={target.id} disabled={busy} onChange={event => { const item = presentations.find(row => row.id === event.target.value); if (item) setTarget({ type: 'presentation', id: item.id, name: item.title }); }}>
            {presentations.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
      </fieldset>}
      <label className="field"><span>Email addresses</span>
        <textarea value={emails} onChange={event => setEmails(event.target.value)} rows={2} placeholder="name@example.com, another@example.com" disabled={busy}
          aria-describedby={`${ids}-emails-hint`} aria-invalid={invalid.length > 0 || undefined} autoComplete="off" spellCheck={false} />
        <small id={`${ids}-emails-hint`} className="muted">Separate several addresses with commas or new lines. everyone.film addresses join as Team, others as Guests.</small>
      </label>
      {list.length > 0 && <ul className="invite-chips" aria-label="Addresses to invite">{list.map(item => <li key={item} className={`chip${looksLikeEmail(item) ? '' : ' chip-error'}`}>{item}</li>)}</ul>}
      {viewOnly ? <p className="small muted invite-view-only"><Icon name="eye" />They can view this presentation and leave comments. To let them edit, invite them to the workspace.</p>
      : <fieldset className="field invite-roles"><legend>Role</legend>
        {(['viewer', 'editor', 'manager'] as const).map(value => <label key={value} className="invite-choice">
          <input type="radio" name={`${ids}-role`} value={value} checked={role === value} onChange={() => setRole(value)} disabled={busy} />
          <span><strong>{ROLE_LABEL[value]}</strong><small className="muted">{ROLE_HINT[value]}</small></span></label>)}
      </fieldset>}
      <fieldset className="field invite-duration"><legend>Access ends</legend>
        <div className="invite-segments">{DURATIONS.map(item => <label key={item.value} className="invite-segment">
          <input type="radio" name={`${ids}-duration`} value={item.value} checked={duration === item.value} onChange={() => setDuration(item.value)} disabled={busy} />
          <span>{item.label}</span></label>)}</div>
        {duration === 'custom' && <label className="field"><span>Last day of access</span><input type="date" value={customDate} onChange={event => setCustomDate(event.target.value)} disabled={busy} required /></label>}
      </fieldset>
      <label className="field"><span>Message (optional)</span>
        <textarea value={message} onChange={event => setMessage(event.target.value)} rows={2} maxLength={1000} disabled={busy} placeholder="Shown on the invitation page." /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="button-row">
        <button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Creating links…' : list.length > 1 ? `Create ${list.length} invite links` : 'Create invite link'}</button>
        {onClose && <button type="button" className="button" onClick={onClose} disabled={busy}>Done</button>}
      </div>
    </form>
  </div>;
}
