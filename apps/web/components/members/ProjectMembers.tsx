'use client';

import { useCallback, useEffect, useId, useState, type SyntheticEvent } from 'react';
import type { InvitationLink, MemberRole, ProjectInvitation, ProjectMember, ProjectMembers as Members } from '../../../../packages/domain/src/members-types';
import { api, ApiError, errorMessage, mutation } from '../api';
import { Loading } from '../Feedback';
import { Icon } from '../Icon';
import { useConfirm } from '../ui/Confirm';
import { useToast } from '../ui/Toast';
import type { InviteScopes } from '../../../../packages/domain/src/access-scopes';
import { InviteLinkRow } from './InviteForm';
import { InviteModal } from './InviteModal';
import { ScopeAccess } from './ScopeAccess';
import { DURATIONS, ROLE_LABEL, accessEnd, formatDay, formatWhen, type Duration } from './member-format';
import { accessMessage, transferOwnership, type MembersWithOwner } from '../access/access-api';
import { useMyAccess } from '../access/MyAccess';

/** c25 per-member fields (absent on older servers). */
type C25Member = ProjectMember & { is_owner?: boolean; can_transfer?: boolean };
const ownerOf = (member: ProjectMember, data: MembersWithOwner) => (member as C25Member).is_owner === true || (data.owner?.principal_id !== undefined && data.owner.principal_id === member.principal_id);

const encode = encodeURIComponent;

/** The project's people: Team/Guest, role, when access ends, who invited them and last activity, plus pending
 * invitations. Managers change roles; the inviter or a manager changes the end date, removes access, withdraws or
 * renews an invitation. Mounted in Project settings, on the project page, and (at merge) in the Share popup. */
/** Invite people opens the invite modal (package L). `manageOnly` is the modal's own Manage access view: the full list
 * without its Invite button. */
export function ProjectMembers({ projectId, compact = false, manageOnly = false }: { projectId: string; compact?: boolean; manageOnly?: boolean }) {
  const ids = useId();
  const [data, setData] = useState<MembersWithOwner | null>(null);
  // c25: only real members are listed (admins are hidden by the server), one of them the Owner. The owner's own
  // access is locked (transfer ownership first); end dates are for guests only, Team access never ends.
  const c25 = useMyAccess().status === 'ready';
  const [error, setError] = useState('');
  // Before m47 (or for a project the caller cannot list) there is no members service: the panel stays out of the way.
  const [absent, setAbsent] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [inviting, setInviting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [renewed, setRenewed] = useState<InvitationLink | null>(null);
  const confirm = useConfirm(); const toast = useToast();
  const reload = useCallback(() => setRefresh(value => value + 1), []);
  useEffect(() => {
    let current = true;
    api<Members>(`/api/v1/projects/${encode(projectId)}/members`).then(result => { if (current) { setData(result.data); setError(''); } })
      .catch(reason => { if (!current) return;
        if (reason instanceof ApiError && (reason.status === 404 || reason.code === 'FEATURE_NOT_IMPLEMENTED')) setAbsent(true); else setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [projectId, refresh]);

  async function run(id: string, action: () => Promise<Members | void>, done: string) {
    setBusy(id);
    try { const next = await action(); if (next) setData(next); else reload(); toast({ message: done }); }
    catch (reason) { toast({ message: accessMessage(reason) ?? errorMessage(reason), tone: 'error' }); reload(); }
    finally { setBusy(null); }
  }
  const patchMember = (member: ProjectMember, body: { role?: MemberRole; expires_at?: string | null }, done: string) => run(member.principal_id,
    async () => (await api<Members>(`/api/v1/projects/${encode(projectId)}/members/${encode(member.principal_id)}`, mutation('PATCH', { row_version: member.row_version, ...body }))).data, done);
  async function revokeMember(member: ProjectMember) {
    if (!await confirm({ title: `Remove ${member.name}?`, description: 'They lose access to this project right away. You can invite them again later.', confirmLabel: 'Remove access', danger: true })) return;
    await run(member.principal_id, async () => (await api<Members>(`/api/v1/projects/${encode(projectId)}/members/${encode(member.principal_id)}`, mutation('DELETE', { row_version: member.row_version }))).data, `${member.name} no longer has access.`);
  }
  async function transfer(member: ProjectMember) {
    if (!data) return;
    const current = data.owner;
    if (!await confirm({ title: `Make ${member.name} the owner?`, description: `${member.name} becomes the owner of this project: they can archive it for everyone and transfer it again. ${current?.name ? `${current.name} stays` : 'The current owner stays'} on the project as a Manager.`, confirmLabel: 'Transfer ownership' })) return;
    if (!current) { toast({ message: 'The owner could not be read. Reload and try again.', tone: 'error' }); return; }
    await run(member.principal_id, () => transferOwnership(projectId, { principal_id: member.principal_id, row_version: current.row_version }), `${member.name} is now the owner.`);
  }
  async function revokeInvitation(invitation: ProjectInvitation) {
    if (!await confirm({ title: `Withdraw the invitation to ${invitation.email}?`, description: 'The link stops working.', confirmLabel: 'Withdraw', danger: true })) return;
    await run(invitation.id, async () => { await api(`/api/v1/invitations/${encode(invitation.id)}/revoke`, mutation('POST', { row_version: invitation.row_version })); }, 'Invitation withdrawn.');
  }
  async function resend(invitation: ProjectInvitation) {
    setBusy(invitation.id);
    try { const link = (await api<InvitationLink>(`/api/v1/invitations/${encode(invitation.id)}/resend`, mutation('POST', { row_version: invitation.row_version }))).data; setRenewed(link); reload(); }
    catch (reason) { toast({ message: errorMessage(reason), tone: 'error' }); }
    finally { setBusy(null); }
  }

  if (absent) return null;
  if (!data) return <section className="members-panel paper-surface" aria-labelledby={`${ids}-title`}><h2 id={`${ids}-title`} className="members-title">Members</h2>
    {error ? <p className="members-unavailable" role="alert">{error} <button type="button" className="button button-small" onClick={reload}>Try again</button></p> : <Loading label="Loading members…" />}</section>;
  return <section className={`members-panel${manageOnly ? '' : ' paper-surface'}${compact ? ' members-compact' : ''}`} aria-labelledby={`${ids}-title`} data-members-panel="">
    <header className="members-head">
      <div><h2 id={`${ids}-title`} className="members-title">Members<span className="brand-stop" aria-hidden="true">.</span></h2>
        <p className="small muted">{data.members.length} {data.members.length === 1 ? 'person has' : 'people have'} access{data.invitations.length ? ` · ${data.invitations.length} invited` : ''}</p></div>
      {data.can_manage && !manageOnly && <button type="button" className="button button-primary button-small" onClick={() => { setInviting(true); setRenewed(null); }}><Icon name="plus" />Invite people</button>}
    </header>
    {inviting && <InviteModal projectId={projectId} onChanged={reload} onClose={() => { setInviting(false); reload(); }} />}
    {renewed && <section className="invite-results" aria-label="New invite link"><p className="small muted"><Icon name="lock" />New link for {renewed.invitation.email}. The old link no longer works. Copy it now: it is not shown again.</p>
      <ul className="invite-link-list"><InviteLinkRow email={renewed.invitation.email} link={renewed} /></ul>
      <button type="button" className="button button-small" onClick={() => setRenewed(null)}>Done</button></section>}
    <ul className="members-list" aria-label="People with access">
      {data.members.map(member => <MemberRow key={member.principal_id} member={member} busy={busy === member.principal_id} c25={c25} owner={ownerOf(member, data)}
        onTransfer={(member as C25Member).can_transfer && !ownerOf(member, data) ? () => void transfer(member) : undefined}
        onRole={role => void patchMember(member, { role }, `${member.name} is now ${ROLE_LABEL[role].toLowerCase()}.`)}
        onExpiry={value => void patchMember(member, { expires_at: value }, value ? `Access for ${member.name} now ends ${formatDay(value)}.` : `Access for ${member.name} no longer ends.`)}
        onRevoke={() => void revokeMember(member)} />)}
    </ul>
    {data.invitations.length > 0 && <>
      <h3 className="members-subtitle">Invited, not joined yet</h3>
      <ul className="members-list members-invites" aria-label="Pending invitations">
        {data.invitations.map(invitation => <li key={invitation.id} className="member-row" data-invitation={invitation.email}>
          <span className="member-avatar member-avatar-pending" aria-hidden="true"><Icon name="clock" /></span>
          <div className="member-main"><div className="member-name"><strong>{invitation.email}</strong>
            <span className={`badge ${invitation.label === 'team' ? 'badge-ok' : 'badge-outline'}`}>{invitation.label === 'team' ? 'Team' : 'Guest'}</span></div>
            <p className="small muted">{ROLE_LABEL[invitation.role]} · access {invitation.access_expires_at ? `until ${formatDay(invitation.access_expires_at)}` : 'never ends'} · invited by {invitation.invited_by.name}
              {' · '}{invitation.status === 'expired' ? 'link expired' : `link valid until ${formatDay(invitation.invite_expires_at)}`}</p></div>
          <div className="member-actions">
            <button type="button" className="button button-small" disabled={busy === invitation.id} onClick={() => void resend(invitation)}><Icon name="refresh" />New link</button>
            <button type="button" className="icon-button icon-button-small" aria-label={`Withdraw the invitation to ${invitation.email}`} disabled={busy === invitation.id} onClick={() => void revokeInvitation(invitation)}><Icon name="close" /></button>
          </div></li>)}
      </ul></>}
    {data.can_manage && <BeyondWorkspace projectId={projectId} manageOnly={manageOnly} />}
  </section>;
}

/** Access granted above or beside this workspace (m69g): its folder, and presentations shared one by one. Each list
 * loads when opened. Absent before m69g or when nothing can be managed here. */
function BeyondWorkspace({ projectId, manageOnly }: { projectId: string; manageOnly: boolean }) {
  const [scopes, setScopes] = useState<InviteScopes | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let current = true;
    api<InviteScopes>(`/api/v1/projects/${encode(projectId)}/invite-scopes`).then(result => { if (current) setScopes(result.data); }).catch(() => undefined);
    return () => { current = false; };
  }, [projectId]);
  if (!scopes) return null;
  const folder = scopes.folder?.can_invite ? scopes.folder : null;
  const presentations = scopes.presentations.filter(item => item.can_invite);
  if (!folder && !presentations.length) return null;
  const toggle = (key: string) => (event: SyntheticEvent<HTMLDetailsElement>) => { const isOpen = event.currentTarget.open; setOpen(value => ({ ...value, [key]: isOpen })); };
  return <div className="members-beyond">
    <h3 className="members-subtitle">Access beyond this workspace</h3>
    {folder && <details className="members-scope" onToggle={toggle(`f:${folder.id}`)}><summary><Icon name="layers" />Folder <span dir="auto">{folder.name}</span></summary>
      {open[`f:${folder.id}`] && <ScopeAccess type="folder" id={folder.id} name={folder.name} bare manageOnly={manageOnly} />}</details>}
    {presentations.map(item => <details key={item.id} className="members-scope" onToggle={toggle(`p:${item.id}`)}><summary><Icon name="slides" /><span dir="auto">{item.title}</span></summary>
      {open[`p:${item.id}`] && <ScopeAccess type="presentation" id={item.id} name={item.title} bare manageOnly={manageOnly} />}</details>)}
  </div>;
}

function MemberRow({ member, busy, c25, owner, onTransfer, onRole, onExpiry, onRevoke }: { member: ProjectMember; busy: boolean; c25: boolean; owner: boolean; onTransfer?: () => void;
  onRole: (role: MemberRole) => void; onExpiry: (value: string | null) => void; onRevoke: () => void }) {
  const guest = member.kind !== 'internal';
  // c25: nobody changes the owner's access; Team access never ends, so only guests have an end date; guests are
  // Viewer or Editor. The server checks every change again.
  const canRole = member.can_change_role && !(c25 && owner);
  const canExpiry = member.can_change_expiry && !(c25 && (owner || !guest));
  const canRevoke = member.can_revoke && !(c25 && owner);
  const durations = c25 ? DURATIONS.filter(item => item.value !== 'never') : DURATIONS;
  const roles: MemberRole[] = c25 && guest ? ['viewer', 'editor'] : ['viewer', 'editor', 'manager'];
  const ids = useId();
  const [editingEnd, setEditingEnd] = useState(false);
  const [duration, setDuration] = useState<Duration>('30');
  const [customDate, setCustomDate] = useState('');
  const [endError, setEndError] = useState('');
  const initials = member.name.split(/\s+/u).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?';
  function saveEnd() {
    try { const value = accessEnd(duration, customDate); setEndError(''); setEditingEnd(false); onExpiry(value); }
    catch (reason) { setEndError(errorMessage(reason)); }
  }
  return <li className="member-row" data-member={member.principal_id} data-status={member.status} aria-busy={busy || undefined}>
    <span className="member-avatar" aria-hidden="true">{initials}</span>
    <div className="member-main">
      <div className="member-name"><strong>{member.name}{member.is_self ? ' (you)' : ''}</strong>
        {owner && <span className="badge badge-owner">Owner</span>}
        <span className={`badge ${member.kind === 'internal' ? 'badge-ok' : 'badge-outline'}`}>{member.kind === 'internal' ? 'Team' : 'Guest'}</span>
        {member.status === 'expired' && <span className="badge badge-pending">Access ended</span>}</div>
      <p className="small muted">{[member.email, member.status === 'expired' ? `Ended ${formatDay(member.expires_at)}` : member.expires_at ? `Until ${formatDay(member.expires_at)}` : 'Never ends',
        member.source === 'folder' && member.via_folder ? `Through folder ${member.via_folder.name}` : null, member.invited_by ? `Invited by ${member.invited_by.name}` : null, member.email !== null && !member.is_self ? `Last active: ${formatWhen(member.last_active_at)}` : null].filter(Boolean).join(' · ')}</p>
      {editingEnd && <div className="member-end-editor" role="group" aria-label={`When access ends for ${member.name}`}>
        <div className="invite-segments">{durations.map(item => <label key={item.value} className="invite-segment">
          <input type="radio" name={`${ids}-end`} value={item.value} checked={duration === item.value} onChange={() => setDuration(item.value)} /><span>{item.value === 'never' ? item.label : item.value === 'custom' ? item.label : `${item.label} from today`}</span></label>)}</div>
        {duration === 'custom' && <label className="field"><span>Last day of access</span><input type="date" value={customDate} onChange={event => setCustomDate(event.target.value)} /></label>}
        {endError && <p className="form-error" role="alert">{endError}</p>}
        <div className="button-row"><button type="button" className="button button-primary button-small" onClick={saveEnd}>Save end date</button><button type="button" className="button button-small" onClick={() => setEditingEnd(false)}>Cancel</button></div>
      </div>}
    </div>
    <div className="member-actions">
      {canRole ? <label className="member-role"><span className="sr-only">Role for {member.name}</span>
        <select value={member.role} disabled={busy} onChange={event => onRole(event.target.value as MemberRole)}>
          {roles.map(role => <option key={role} value={role}>{ROLE_LABEL[role]}</option>)}</select></label>
        : <span className="member-role-label">{owner && c25 ? 'Owner' : ROLE_LABEL[member.role]}</span>}
      {onTransfer && <button type="button" className="button button-small button-quiet member-transfer" disabled={busy} onClick={onTransfer} aria-label={`Transfer ownership to ${member.name}`}><Icon name="user" />Make owner</button>}
      {canExpiry && !editingEnd && <button type="button" className="button button-small button-quiet member-end" disabled={busy} onClick={() => setEditingEnd(true)}><Icon name="clock" />{member.status === 'expired' ? 'Extend' : 'End date'}</button>}
      {canRevoke && <button type="button" className="icon-button icon-button-small member-remove" aria-label={`Remove ${member.name}`} disabled={busy} onClick={onRevoke}><Icon name="trash" /></button>}
    </div>
  </li>;
}
