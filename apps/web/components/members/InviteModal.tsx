'use client';

import { Fragment, useCallback, useEffect, useId, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react';
import type { MemberRole, ProjectMember, ProjectMembers as Members } from '../../../../packages/domain/src/members-types';
import type { InviteScopes, ScopeAccess as Access } from '../../../../packages/domain/src/access-scopes';
import { api, ApiError, errorMessage, mutation } from '../api';
import { Icon, type IconName } from '../Icon';
import { ResponsiveModal } from '../ui/ResponsiveModal';
import { useToast } from '../ui/Toast';
import { AddedRow, InviteLinkRow, SCOPE_HINT, inviteEndpoint, type AnyLink, type InviteAnswer, type InviteTarget } from './InviteForm';
import { accessMessage, isTeamEmail, type MembersWithOwner } from '../access/access-api';
import { useMyAccess } from '../access/MyAccess';
import { ProjectMembers } from './ProjectMembers';
import { ScopeAccess } from './ScopeAccess';
import { DURATIONS, MAX_INVITES, ROLE_HINT, ROLE_LABEL, accessEnd, formatDay, initialsOf, looksLikeEmail, takeEmails, type Duration } from './member-format';

/* Invite modal (work package L). One dialog for every "Invite people": what you invite to on top (Folder › Workspace ›
   Presentation, which is also the scope picker), one row with email chips, role and Invite, an optional message kept
   closed, and the first five people with access. "+N more" / Manage access swaps the body for the full list, where
   end dates, removals and new links live (ProjectMembers / ScopeAccess, unchanged).

   The modal never scrolls: it is at most 640px wide and 80% of the window high, and only the chip field, the new
   links and the people lists scroll inside it. Under 600px (package H's phone breakpoint) it is H's full-screen
   sheet and the Invite button moves to the sticky footer.

   Permissions are package G's: the scopes offered come from /invite-scopes (only those the caller can invite to),
   the invite row shows only when the chosen scope's list says can_manage, and the server checks everything again. */

const encode = encodeURIComponent;
const PREVIEW = 5;
type ScopeType = InviteTarget['type'];
const TYPE_ICON: Record<ScopeType, IconName> = { folder: 'layers', workspace: 'projects', presentation: 'slides' };
const TYPE_LABEL: Record<ScopeType, string> = { folder: 'Folder', workspace: 'Workspace', presentation: 'Presentation' };
const ORDER: Record<ScopeType, number> = { folder: 0, workspace: 1, presentation: 2 };
const scopeBase = (type: 'folder' | 'presentation', id: string) => `/api/v1/${type === 'folder' ? 'folders' : 'presentation-series'}/${encode(id)}`;

type Result = { email: string; link?: AnyLink; added?: InviteAnswer; error?: string };
/** c25: guests' access always ends (no "Never ends"); Team access never ends. */
const GUEST_DURATIONS = DURATIONS.filter(item => item.value !== 'never');
type People = { key: string; members?: Members; access?: Access };
type Row = { key: string; name: string; detail: string; initials: string | null; guest: boolean; role: MemberRole; pending: boolean; expired: boolean; owner?: boolean; member?: ProjectMember };

function rowsOf(people: People): Row[] {
  const invited = (people.members?.invitations ?? people.access?.invitations ?? []).map(item => ({ key: item.id, name: item.email, initials: null, guest: item.label === 'guest',
    role: item.role, pending: true, expired: item.status === 'expired',
    detail: item.status === 'expired' ? 'Invited · link expired' : `Invited · link valid until ${formatDay(item.invite_expires_at)}` }));
  const ownerId = (people.members as MembersWithOwner | undefined)?.owner?.principal_id ?? undefined;
  const members: Row[] = people.members ? people.members.members.map(member => ({ key: member.principal_id, name: `${member.name}${member.is_self ? ' (you)' : ''}`, initials: initialsOf(member.name),
    guest: member.kind !== 'internal', role: member.role, pending: false, expired: member.status === 'expired', member, owner: isOwner(member, ownerId),
    detail: member.status === 'expired' ? `Access ended ${formatDay(member.expires_at)}` : member.source === 'folder' && member.via_folder ? `Through folder ${member.via_folder.name}` : member.email ?? '' }))
    : (people.access?.people ?? []).map(person => ({ key: person.grant_id, name: `${person.name}${person.is_self ? ' (you)' : ''}`, initials: initialsOf(person.name), guest: person.kind !== 'internal',
      role: person.role, pending: false, expired: person.status === 'expired', detail: person.status === 'expired' ? `Access ended ${formatDay(person.expires_at)}` : person.email ?? '' }));
  return [...members, ...invited];
}

const isOwner = (member: ProjectMember, ownerId: string | undefined) => (member as ProjectMember & { is_owner?: boolean }).is_owner === true || (ownerId !== undefined && member.principal_id === ownerId);

/** `projectId` opens from a project (the folder, the workspace or one of its presentations can be chosen); `scope` fixes
 * the target (a folder's own Invite people). */
export function InviteModal({ projectId, scope, onClose, onChanged }: { projectId?: string; scope?: InviteTarget; onClose: () => void; onChanged?: () => void }) {
  const ids = useId(); const formId = `${ids}-form`;
  const toast = useToast();
  const emailRef = useRef<HTMLInputElement>(null);
  const [options, setOptions] = useState<InviteScopes | null>(null);
  const [target, setTarget] = useState<InviteTarget>(scope ?? { type: 'workspace', id: projectId ?? '' });
  const [view, setView] = useState<'invite' | 'manage'>('invite');
  const [people, setPeople] = useState<People | null>(null);
  // A failed load, keyed to its scope so switching scopes never shows another scope's error.
  const [failure, setFailure] = useState<{ key: string; absent: boolean; error: string } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const reload = useCallback(() => setRefresh(value => value + 1), []);
  // c25: Team addresses with an account are added at once (no link); guests get a link and an end date (default 30
  // days). Before c25 every invite is a copy-once link with an optional end.
  const c25 = useMyAccess().status === 'ready';

  const [chips, setChips] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [role, setRole] = useState<MemberRole>('editor');
  const [duration, setDuration] = useState<Duration>('30');
  const [customDate, setCustomDate] = useState('');
  const [message, setMessage] = useState('');
  const [messageOpen, setMessageOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<Result[]>([]);

  useEffect(() => {
    if (scope || !projectId) return;
    let current = true;
    // Before m69g (or when the scopes cannot be read) the modal invites to the workspace only.
    api<InviteScopes>(`/api/v1/projects/${encode(projectId)}/invite-scopes`).then(result => { if (current) setOptions(result.data); }).catch(() => undefined);
    return () => { current = false; };
  }, [projectId, scope]);

  const targetKey = `${target.type}:${target.id}`;
  useEffect(() => {
    let current = true;
    const key = `${target.type}:${target.id}`;
    const request: Promise<People> = target.type === 'workspace'
      ? api<Members>(`/api/v1/projects/${encode(target.id)}/members`).then(result => ({ key, members: result.data }))
      : api<Access>(`${scopeBase(target.type, target.id)}/access`).then(result => ({ key, access: result.data }));
    request.then(next => { if (current) { setPeople(next); setFailure(null); } }).catch(reason => { if (!current) return;
      const absent = reason instanceof ApiError && (reason.status === 404 || reason.code === 'FEATURE_NOT_IMPLEMENTED');
      setFailure({ key, absent, error: absent ? '' : errorMessage(reason) }); });
    return () => { current = false; };
  }, [target.type, target.id, refresh]);

  const loaded = people?.key === targetKey ? people : null;
  const absent = failure?.key === targetKey && failure.absent;
  const peopleError = failure?.key === targetKey ? failure.error : '';
  // While a scope's list loads, a scope /invite-scopes offered keeps the form up (no flicker when switching scopes).
  const offered = target.type === 'workspace' ? options?.workspace.can_invite : target.type === 'folder' ? options?.folder?.can_invite
    : options?.presentations.some(item => item.id === target.id && item.can_invite);
  const canInvite = loaded ? Boolean(loaded.members?.can_manage ?? loaded.access?.can_manage) : Boolean(offered) && !absent;
  // The form mounts once the caller may invite, after the dialog took focus: hand focus to the email field once.
  const focused = useRef(false);
  useEffect(() => {
    if (!canInvite || focused.current || !emailRef.current) return;
    focused.current = true;
    const active = document.activeElement;
    if (!(active instanceof HTMLInputElement || active instanceof HTMLSelectElement || active instanceof HTMLTextAreaElement)) emailRef.current.focus();
  }, [canInvite]);
  const viewOnly = target.type === 'presentation';
  const rows = loaded ? rowsOf(loaded) : [];
  const pending = takeEmails(chips, draft, true).chips;
  const guests = c25 && pending.some(item => !isTeamEmail(item));
  const teamOnly = c25 && pending.length > 0 && !guests;
  // Guests are Viewer or Editor only; a Manager choice falls back to Editor while a guest address is in the list.
  const roles: MemberRole[] = guests ? ['viewer', 'editor'] : ['viewer', 'editor', 'manager'];
  const shownRole: MemberRole = guests && role === 'manager' ? 'editor' : role;
  const durations = c25 ? GUEST_DURATIONS : DURATIONS;
  const shownDuration: Duration = c25 && duration === 'never' ? '30' : duration;
  const inviteLabel = busy ? 'Inviting…' : pending.length > 1 ? `Invite ${pending.length}` : 'Invite';

  function choose(next: InviteTarget) { if (busy) return; setTarget(next); setView('invite'); }

  function type(value: string) { const next = takeEmails(chips, value); setChips(next.chips); setDraft(next.rest); setError(''); }
  function commit() { if (!draft.trim()) return; const next = takeEmails(chips, draft, true); setChips(next.chips); setDraft(''); }
  function paste(event: ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData('text');
    if (!/[\s,;]/u.test(text.trim())) return; // one address: let it land in the box as typed
    event.preventDefault();
    const next = takeEmails(chips, `${draft} ${text}`, true); setChips(next.chips); setDraft(''); setError('');
  }
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') { event.preventDefault(); if (draft.trim()) commit(); else if (chips.length) void submit(); }
    else if (event.key === 'Backspace' && !draft && chips.length) { event.preventDefault(); setChips(chips.slice(0, -1)); }
  }
  const remove = (email: string) => { setChips(chips.filter(item => item !== email)); emailRef.current?.focus(); };

  async function submit(event?: FormEvent) {
    event?.preventDefault(); if (busy) return; setError('');
    const list = pending; setChips(list); setDraft('');
    if (!list.length) { setError('Add at least one email address.'); emailRef.current?.focus(); return; }
    const invalid = list.filter(item => !looksLikeEmail(item));
    if (invalid.length) { setError(`Check ${invalid.length === 1 ? 'this address' : 'these addresses'}: ${invalid.join(', ')}`); return; }
    if (list.length > MAX_INVITES) { setError(`Invite at most ${MAX_INVITES} people at a time.`); return; }
    let end: string | null;
    try { end = c25 && !list.some(item => !isTeamEmail(item)) ? null : accessEnd(shownDuration, customDate); } catch (reason) { setError(errorMessage(reason)); return; }
    setBusy(true);
    const next: Result[] = [];
    for (const email of list) {
      try {
        const team = c25 && isTeamEmail(email);
        const body = { email, role: viewOnly ? 'viewer' : team ? role : shownRole, access_expires_at: team ? null : end, ...(message.trim() ? { message: message.trim() } : {}) };
        const answer = (await api<InviteAnswer>(inviteEndpoint(target), mutation('POST', body))).data;
        next.push(answer.delivery === 'added' ? { email, added: answer } : { email, link: answer as AnyLink });
      } catch (reason) {
        next.push({ email, error: accessMessage(reason) ?? errorMessage(reason) });
      }
    }
    setBusy(false);
    setResults(previous => [...next, ...previous.filter(old => !next.some(item => item.email === old.email))]);
    setChips(next.filter(item => item.error).map(item => item.email));
    // The message is kept for the next invite but folds away, so the new links have the room.
    if (next.some(item => item.link || item.added)) { setMessageOpen(false); reload(); onChanged?.(); }
  }

  async function changeRole(member: ProjectMember, value: MemberRole) {
    setRowBusy(member.principal_id);
    try {
      const next = (await api<Members>(`/api/v1/projects/${encode(target.id)}/members/${encode(member.principal_id)}`, mutation('PATCH', { row_version: member.row_version, role: value }))).data;
      setPeople({ key: targetKey, members: next }); onChanged?.();
      toast({ message: `${member.name} is now ${ROLE_LABEL[value].toLowerCase()}.` });
    } catch (reason) { toast({ message: accessMessage(reason) ?? errorMessage(reason), tone: 'error' }); reload(); }
    finally { setRowBusy(null); }
  }

  const manage = view === 'manage';
  const title = manage ? 'Manage access' : canInvite || !loaded ? 'Invite people' : 'People with access';
  return <ResponsiveModal title={title} onClose={onClose} size="md" busy={busy} initialFocus={emailRef}
    className={`invite-modal${manage ? ' invite-modal-manage' : ''}`}
    headerActions={manage ? <button type="button" className="button button-small button-quiet" onClick={() => { setView('invite'); reload(); }}><Icon name="chevron-left" />Back</button> : undefined}
    footer={!manage && canInvite ? <button type="submit" form={formId} className="button button-primary invite-foot-submit" disabled={busy}><Icon name="user-plus" />{inviteLabel}</button> : undefined}>
    <ScopeCrumbs ids={ids} label={manage ? 'Access to' : 'Invite to'} scope={scope} options={options} projectId={projectId} target={target} onTarget={choose} disabled={busy} />

    {manage ? <div className="invite-manage">
      {target.type === 'workspace' ? <ProjectMembers projectId={target.id} compact manageOnly />
        : <ScopeAccess type={target.type} id={target.id} name={target.name} bare manageOnly />}
    </div> : <>
      {absent && <p className="members-unavailable">People can't be invited here yet.</p>}
      {canInvite && <form id={formId} className="invite-compose" onSubmit={submit} noValidate aria-label="Invite by email">
        <div className="invite-row">
          <div className="invite-chipfield" data-invalid={chips.some(item => !looksLikeEmail(item)) || undefined} onMouseDown={event => { if (event.target === event.currentTarget) { event.preventDefault(); emailRef.current?.focus(); } }}>
            {chips.length > 0 && <ul className="invite-chip-list" aria-label="Addresses to invite">
              {chips.map(item => <li key={item} className="invite-chip" data-invalid={!looksLikeEmail(item) || undefined}>
                <span dir="ltr">{item}</span>
                <button type="button" aria-label={`Remove ${item}`} onClick={() => remove(item)} disabled={busy}><Icon name="close" /></button></li>)}
            </ul>}
            <input ref={emailRef} type="text" inputMode="email" value={draft} onChange={event => type(event.target.value)} onPaste={paste} onKeyDown={keys}
              placeholder={chips.length ? 'Add more…' : 'Emails, separated by commas'} aria-label="Email addresses" aria-describedby={`${ids}-hint`}
              autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={busy} />
          </div>
          {viewOnly ? <span className="invite-role-fixed" title={SCOPE_HINT.presentation}><Icon name="eye" />Can view</span>
            : <label className="invite-role"><span className="sr-only">Role</span>
              <select value={shownRole} onChange={event => setRole(event.target.value as MemberRole)} disabled={busy}>
                {roles.map(value => <option key={value} value={value} title={ROLE_HINT[value]}>{ROLE_LABEL[value]}</option>)}</select></label>}
          <button type="submit" className="button button-primary invite-row-submit" disabled={busy}>{inviteLabel}</button>
        </div>
        <p id={`${ids}-hint`} className="invite-hint" title="everyone.film addresses join as Team, others as Guests.">
          {viewOnly ? 'View and comment only.' : ROLE_HINT[shownRole]}{' '}{c25 ? guests ? 'Guests are Viewer or Editor and get a link by email.' : 'Colleagues are added at once and told by email.' : 'Links are copied, not emailed.'}</p>
        <div className="invite-meta">
          {teamOnly || (c25 && !guests) ? <span className="invite-meta-field invite-meta-note"><Icon name="clock" />{teamOnly ? "Team access doesn't end" : 'Guests get 30 days by default'}</span>
            : <label className="invite-meta-field"><Icon name="clock" /><span>{c25 ? 'Guest access ends' : 'Access ends'}</span>
            <select value={shownDuration} onChange={event => setDuration(event.target.value as Duration)} disabled={busy}>
              {durations.map(item => <option key={item.value} value={item.value}>{item.value === 'custom' || item.value === 'never' ? item.label : `In ${item.label}`}</option>)}</select></label>}
          {shownDuration === 'custom' && (!c25 || guests) && <input type="date" className="invite-meta-date" value={customDate} onChange={event => setCustomDate(event.target.value)} aria-label="Last day of access" disabled={busy} required />}
          <button type="button" className="invite-meta-toggle" aria-expanded={messageOpen} aria-controls={`${ids}-message`} onClick={() => setMessageOpen(value => !value)}>
            <Icon name={messageOpen ? 'chevron-up' : 'comment'} />{messageOpen ? 'Hide message' : message.trim() ? 'Edit message' : 'Add a message'}</button>
        </div>
        <div id={`${ids}-message`} className="invite-message-field" hidden={!messageOpen}>
          <label><span className="sr-only">Message (optional)</span>
            <textarea value={message} onChange={event => setMessage(event.target.value)} rows={2} maxLength={1000} disabled={busy} placeholder="A note shown on the invitation page (optional)" /></label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </form>}

      {results.length > 0 && <section className="invite-results" aria-labelledby={`${ids}-results`}>
        <div className="invite-results-head"><h3 id={`${ids}-results`}>{results.some(item => item.link) ? 'Invite links' : 'Added'}</h3>
          {results.some(item => item.link) && <p className="small muted"><Icon name="lock" />Copy each now: it works once, lasts 14 days and is not shown again.</p>}</div>
        <ul className="invite-link-list">{results.map(item => item.added ? <AddedRow key={item.email} email={item.email} answer={item.added} />
          : item.link ? <InviteLinkRow key={item.email} email={item.email} link={item.link} />
          : <li key={item.email} className="invite-link-row invite-link-failed" role="alert"><strong>{item.email}</strong><span className="small">{item.error}</span></li>)}</ul>
      </section>}

      {!absent && <section className="invite-people" aria-labelledby={`${ids}-people`}>
        <header className="invite-people-head">
          <h3 id={`${ids}-people`}>People with access</h3>
          {loaded && <span className="invite-people-count">{rows.length}</span>}
          {loaded && rows.length > 0 && <button type="button" className="button button-small button-quiet invite-manage-open" onClick={() => setView('manage')}>Manage access</button>}
        </header>
        {peopleError ? <p className="members-unavailable" role="alert">{peopleError} <button type="button" className="button button-small" onClick={reload}>Try again</button></p>
          : !loaded ? <ul className="invite-people-list" aria-busy="true" aria-label="Loading people">{[0, 1, 2].map(index => <li key={index} className="invite-person invite-person-skeleton" />)}</ul>
          : rows.length === 0 ? <p className="invite-people-empty">Nobody yet. The people you invite show here.</p>
          : <ul className="invite-people-list" aria-label="People with access">
            {rows.slice(0, PREVIEW).map(row => <li key={row.key} className="invite-person" data-pending={row.pending || undefined} data-expired={row.expired || undefined} aria-busy={rowBusy === row.key || undefined}>
              <span className="invite-avatar" aria-hidden="true">{row.initials ?? <Icon name="clock" />}</span>
              <span className="invite-person-main"><span className="invite-person-name"><span dir="auto">{row.name}</span>{row.owner && <span className="badge badge-owner">Owner</span>}{row.guest && <span className="badge badge-outline">Guest</span>}</span>
                {row.detail && <span className="invite-person-detail" dir="auto">{row.detail}</span>}</span>
              {row.member?.can_change_role && !row.owner ? <label className="invite-role invite-role-small"><span className="sr-only">Role for {row.member.name}</span>
                <select value={row.role} disabled={rowBusy === row.key} onChange={event => { const member = row.member; if (member) void changeRole(member, event.target.value as MemberRole); }}>
                  {(row.guest && c25 ? ['viewer', 'editor'] as const : ['viewer', 'editor', 'manager'] as const).map(value => <option key={value} value={value}>{ROLE_LABEL[value]}</option>)}</select></label>
                : <span className="invite-person-role">{ROLE_LABEL[row.role]}</span>}
            </li>)}
          </ul>}
        {rows.length > PREVIEW && <button type="button" className="invite-more" onClick={() => setView('manage')}>
          <span className="invite-more-faces" aria-hidden="true">{rows.slice(PREVIEW, PREVIEW + 3).map(row => <span key={row.key}>{row.initials ?? '·'}</span>)}</span>
          +{rows.length - PREVIEW} more<Icon name="chevron-right" /></button>}
      </section>}
    </>}
  </ResponsiveModal>;
}

type Crumb = { type: ScopeType; id: string; name: string; selectable: boolean };
/** "Invite to" (Manage access: "Access to") Folder › Workspace › Presentation. Each crumb you may invite to is a radio; the chosen one and those it
 * covers (access flows down) are lit. A fixed scope shows its single crumb. */
function ScopeCrumbs({ ids, label, scope, options, projectId, target, onTarget, disabled }: { ids: string; label: string; scope?: InviteTarget; options: InviteScopes | null; projectId?: string;
  target: InviteTarget; onTarget: (target: InviteTarget) => void; disabled: boolean }) {
  const presentations = options?.presentations.filter(item => item.can_invite) ?? [];
  const chosen = target.type === 'presentation' ? presentations.find(item => item.id === target.id) ?? presentations[0] : presentations[0];
  const crumbs: Crumb[] = scope ? [{ type: scope.type, id: scope.id, name: scope.name ?? 'This workspace', selectable: false }] : [
    ...(options?.folder ? [{ type: 'folder' as const, id: options.folder.id, name: options.folder.name, selectable: options.folder.can_invite }] : []),
    { type: 'workspace', id: projectId ?? '', name: options?.workspace.name ?? 'This workspace', selectable: options?.workspace.can_invite !== false },
    ...(chosen ? [{ type: 'presentation' as const, id: chosen.id, name: chosen.title, selectable: true }] : []),
  ];
  const choices = crumbs.filter(crumb => crumb.selectable).length > 1;
  const at = ORDER[target.type];
  // On phones the crumbs are one swipeable strip: keep the chosen one in view.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = strip.current; const current = row?.querySelector<HTMLElement>('[data-current]');
    if (row && current && row.scrollWidth > row.clientWidth) row.scrollLeft += current.getBoundingClientRect().left - row.getBoundingClientRect().left - 8;
  }, [target.type, target.id, crumbs.length]);
  const pick = (crumb: Crumb) => onTarget(crumb.type === 'workspace' ? { type: 'workspace', id: crumb.id, name: crumb.name } : { type: crumb.type, id: crumb.id, name: crumb.name });
  return <div className="invite-to">
    <span className="invite-to-label" id={`${ids}-to`}>{label}</span>
    <div ref={strip} className="invite-crumbs" role={choices ? 'radiogroup' : 'group'} aria-labelledby={`${ids}-to`}>
      {crumbs.map((crumb, index) => <Fragment key={crumb.type}>
        {index > 0 && <Icon name="chevron-right" className="invite-crumb-sep" />}
        <label className="invite-crumb" data-type={crumb.type} data-current={crumb.type === target.type || undefined}
          data-covered={(target.type !== 'presentation' && ORDER[crumb.type] > at) || undefined} data-locked={!crumb.selectable || undefined} title={SCOPE_HINT[crumb.type]}>
          {choices && crumb.selectable && <input type="radio" name={`${ids}-scope`} checked={crumb.type === target.type} disabled={disabled} onChange={() => pick(crumb)} />}
          <Icon name={TYPE_ICON[crumb.type]} /><span className="sr-only">{TYPE_LABEL[crumb.type]} </span><span className="invite-crumb-name" dir="auto">{crumb.name}</span>
        </label>
        {crumb.type === 'presentation' && presentations.length > 1 && <label className="invite-crumb-pick"><span className="sr-only">Which presentation</span>
          <select value={chosen?.id} disabled={disabled} onChange={event => { const item = presentations.find(row => row.id === event.target.value); if (item) onTarget({ type: 'presentation', id: item.id, name: item.title }); }}>
            {presentations.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
      </Fragment>)}
    </div>
    <p className="invite-scope-hint"><Icon name={TYPE_ICON[target.type]} />{SCOPE_HINT[target.type]}</p>
  </div>;
}
