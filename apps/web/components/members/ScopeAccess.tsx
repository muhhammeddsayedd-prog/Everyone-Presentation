'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import type { GrantScopeType, ScopeAccess as Access, ScopeInvitation, ScopePerson } from '../../../../packages/domain/src/access-scopes';
import { api, ApiError, errorMessage, mutation } from '../api';
import { Loading } from '../Feedback';
import { Icon } from '../Icon';
import { useConfirm } from '../ui/Confirm';
import { useToast } from '../ui/Toast';
import { InviteForm } from './InviteForm';
import { ROLE_LABEL, formatDay } from './member-format';

const encode = encodeURIComponent;
const base = (type: GrantScopeType, id: string) => `/api/v1/${type === 'folder' ? 'folders' : 'presentation-series'}/${encode(id)}`;

/** Who has access on a folder or one presentation (m69g), with pending invitations. The inviter or a manager removes
 * access (it ends at once) or withdraws an invitation. `inviting` opens the invite form for this scope straight away. */
export function ScopeAccess({ type, id, name, inviting: startInviting = false, bare = false }: { type: GrantScopeType; id: string; name: string; inviting?: boolean; bare?: boolean }) {
  const ids = useId();
  const [data, setData] = useState<Access | null>(null);
  const [error, setError] = useState('');
  const [absent, setAbsent] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [inviting, setInviting] = useState(startInviting);
  const [busy, setBusy] = useState<string | null>(null);
  const confirm = useConfirm(); const toast = useToast();
  const reload = useCallback(() => setRefresh(value => value + 1), []);
  useEffect(() => {
    let current = true;
    api<Access>(`${base(type, id)}/access`).then(result => { if (current) { setData(result.data); setError(''); } })
      .catch(reason => { if (!current) return;
        if (reason instanceof ApiError && (reason.status === 404 || reason.code === 'FEATURE_NOT_IMPLEMENTED')) setAbsent(true); else setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [type, id, refresh]);

  async function removePerson(person: ScopePerson) {
    const what = type === 'folder' ? 'this folder and every workspace in it' : 'this presentation';
    if (!await confirm({ title: `Remove ${person.name}?`, description: `They lose access to ${what} right away. You can invite them again later.`, confirmLabel: 'Remove access', danger: true })) return;
    setBusy(person.grant_id);
    try { setData((await api<Access>(`/api/v1/access-grants/${encode(person.grant_id)}/revoke`, mutation('POST', { row_version: person.row_version }))).data); toast({ message: `${person.name} no longer has access.` }); }
    catch (reason) { toast({ message: errorMessage(reason), tone: 'error' }); reload(); }
    finally { setBusy(null); }
  }
  async function withdraw(invitation: ScopeInvitation) {
    if (!await confirm({ title: `Withdraw the invitation to ${invitation.email}?`, description: 'The link stops working.', confirmLabel: 'Withdraw', danger: true })) return;
    setBusy(invitation.id);
    try { await api(`/api/v1/scope-invitations/${encode(invitation.id)}/revoke`, mutation('POST', { row_version: invitation.row_version })); toast({ message: 'Invitation withdrawn.' }); reload(); }
    catch (reason) { toast({ message: errorMessage(reason), tone: 'error' }); reload(); }
    finally { setBusy(null); }
  }

  if (absent) return startInviting ? <p className="members-unavailable">People can't be invited here yet.</p> : null;
  const title = type === 'folder' ? 'People with folder access' : 'Shared one by one';
  if (!data) return <section className={`members-panel${bare ? '' : ' paper-surface'}`} aria-labelledby={`${ids}-title`}><h3 id={`${ids}-title`} className="members-subtitle">{title}</h3>
    {error ? <p className="members-unavailable" role="alert">{error} <button type="button" className="button button-small" onClick={reload}>Try again</button></p> : <Loading label="Loading access…" />}</section>;
  const empty = !data.people.length && !data.invitations.length;
  return <section className={`members-panel scope-access${bare ? '' : ' paper-surface'}`} aria-labelledby={`${ids}-title`} data-scope-access={type}>
    <header className="members-head">
      <div><h3 id={`${ids}-title`} className="members-subtitle">{title}</h3>
        <p className="small muted">{type === 'folder' ? 'Access flows down to every workspace in the folder.' : 'View and comment on this presentation only.'}</p></div>
      {data.can_manage && !inviting && <button type="button" className="button button-small" onClick={() => setInviting(true)}><Icon name="plus" />Invite</button>}
    </header>
    {inviting && <InviteForm scope={{ type, id, name }} onInvited={reload} onClose={() => setInviting(false)} />}
    {empty && !inviting && <p className="small muted">Nobody yet.</p>}
    {data.people.length > 0 && <ul className="members-list" aria-label={title}>
      {data.people.map(person => <li key={person.grant_id} className="member-row" data-grant={person.grant_id} data-status={person.status} aria-busy={busy === person.grant_id || undefined}>
        <span className="member-avatar" aria-hidden="true">{person.name.split(/\s+/u).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?'}</span>
        <div className="member-main"><div className="member-name"><strong>{person.name}{person.is_self ? ' (you)' : ''}</strong>
          <span className={`badge ${person.kind === 'internal' ? 'badge-ok' : 'badge-outline'}`}>{person.kind === 'internal' ? 'Team' : 'Guest'}</span>
          {person.status === 'expired' && <span className="badge badge-pending">Access ended</span>}</div>
          <p className="small muted">{[person.email, ROLE_LABEL[person.role], person.expires_at ? `${person.status === 'expired' ? 'Ended' : 'Until'} ${formatDay(person.expires_at)}` : 'Never ends',
            person.invited_by ? `Invited by ${person.invited_by.name}` : null].filter(Boolean).join(' · ')}</p></div>
        <div className="member-actions">{person.can_revoke && <button type="button" className="icon-button icon-button-small member-remove" aria-label={`Remove ${person.name}`}
          disabled={busy === person.grant_id} onClick={() => void removePerson(person)}><Icon name="trash" /></button>}</div>
      </li>)}
    </ul>}
    {data.invitations.length > 0 && <ul className="members-list members-invites" aria-label="Pending invitations">
      {data.invitations.map(invitation => <li key={invitation.id} className="member-row" data-invitation={invitation.email}>
        <span className="member-avatar member-avatar-pending" aria-hidden="true"><Icon name="clock" /></span>
        <div className="member-main"><div className="member-name"><strong>{invitation.email}</strong><span className="badge badge-outline">Invited</span></div>
          <p className="small muted">{ROLE_LABEL[invitation.role]} · invited by {invitation.invited_by.name} · {invitation.status === 'expired' ? 'link expired' : `link valid until ${formatDay(invitation.invite_expires_at)}`}</p></div>
        <div className="member-actions"><button type="button" className="icon-button icon-button-small" aria-label={`Withdraw the invitation to ${invitation.email}`}
          disabled={busy === invitation.id} onClick={() => void withdraw(invitation)}><Icon name="close" /></button></div>
      </li>)}
    </ul>}
  </section>;
}
