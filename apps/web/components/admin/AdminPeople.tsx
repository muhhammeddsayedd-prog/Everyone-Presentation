'use client';

import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import { errorMessage } from '../api';
import { ErrorNotice, Loading } from '../Feedback';
import { Icon, type IconName } from '../Icon';
import { ResponsiveModal } from '../ui/ResponsiveModal';
import { SearchField, useLiveResults, useLiveSearch } from '../ui/useLiveSearch';
import { useToast } from '../ui/Toast';
import { ROLE_LABEL, formatDay, formatWhen, initialsOf } from '../members/member-format';
import { accessMessage, getAdminPerson, personName, isTeamKind, listAdminGuests, listAdminPeople, removePerson, transferPersonProjects,
  type AdminAccessRow, type AdminGuest, type AdminPerson, type AdminPersonDetail, type PersonKind } from '../access/access-api';

/* Settings → People (c25, admins only; owner 2026-12-24). People: everyone in the firm and every guest, with their
   projects and what they own; open a person for their access and recent activity, move their projects to a colleague
   in one step, or remove them from everything. Guests: the audit view — what each guest can open, who invited them,
   when it ends, when they were last active and what they last opened. The server refuses all of it to non-admins. */

type Tab = 'people' | 'guests';
type KindFilter = 'all' | PersonKind;
const KINDS: { value: KindFilter; label: string }[] = [{ value: 'team', label: 'Team' }, { value: 'guest', label: 'Guests' }, { value: 'all', label: 'All' }];
const ACCESS_ICON: Record<AdminAccessRow['type'], IconName> = { project: 'projects', folder: 'layers', presentation: 'slides' };
const ACCESS_TYPE: Record<AdminAccessRow['type'], string> = { project: 'Project', folder: 'Folder', presentation: 'Presentation' };

export function AdminPeople() {
  const ids = useId();
  const [tab, setTab] = useState<Tab>('people');
  return <section className="editor-section settings-section admin-people" id="people" aria-labelledby={`${ids}-title`}>
    <div className="section-heading"><span className="section-icon" aria-hidden="true"><Icon name="user" /></span>
      <div><h2 id={`${ids}-title`}>People</h2><p>Everyone at Everyone and every guest, with what they can open. Only admins see this section.</p></div></div>
    <div className="segmented admin-tabs" role="tablist" aria-label="People or guests">
      {(['people', 'guests'] as const).map(value => <button key={value} type="button" role="tab" id={`${ids}-tab-${value}`} aria-selected={tab === value} aria-controls={`${ids}-panel-${value}`}
        onClick={() => setTab(value)}><Icon name={value === 'people' ? 'people' : 'link'} /><span className="segment-label">{value === 'people' ? 'People' : 'Guests'}</span></button>)}
    </div>
    <div role="tabpanel" id={`${ids}-panel-${tab}`} aria-labelledby={`${ids}-tab-${tab}`}>
      {tab === 'people' ? <PeopleTab /> : <GuestsTab />}
    </div>
  </section>;
}

function KindBadge({ person }: { person: Pick<AdminPerson, 'kind' | 'is_admin'> }) {
  if (person.is_admin) return <span className="badge badge-owner">Admin</span>;
  return isTeamKind(person.kind) ? <span className="badge badge-ok">Team</span> : <span className="badge badge-outline">Guest</span>;
}

function PeopleTab() {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('team');
  const [revision, setRevision] = useState(0);
  const [open, setOpen] = useState<AdminPerson | null>(null);
  const { term } = useLiveSearch(query);
  const list = useLiveResults<AdminPerson>(`people|${term}|${kind}|${revision}`, (cursor, signal) => listAdminPeople({ q: term, kind, cursor, limit: 50 }, signal));
  return <div className="admin-people-tab">
    <div className="admin-toolbar">
      <SearchField label="Search people by name or email" placeholder="Search people" value={query} onValueChange={setQuery} busy={list.loading} />
      <div className="segmented" role="group" aria-label="Which people">{KINDS.map(item => <button key={item.value} type="button" aria-pressed={kind === item.value} onClick={() => setKind(item.value)}>
        <span className="segment-label">{item.label}</span></button>)}</div>
    </div>
    {list.error && <ErrorNotice message={list.error} retry={list.reload} />}
    {list.initial ? <Loading label="Loading people…" /> : list.items.length === 0 ? <p className="admin-empty">{term ? 'Nobody matches this search.' : 'Nobody here yet.'}</p>
      : <ul className="admin-people-list" aria-label="People">
        <li className="admin-people-head" aria-hidden="true"><span>Name</span><span>Projects</span><span>Owns</span><span>Last active</span></li>
        {list.items.map(person => <li key={person.principal_id}>
          <button type="button" className="admin-person-row" onClick={() => setOpen(person)} aria-label={`Open ${personName(person)}`}>
            <span className="admin-person-who"><span className="member-avatar" aria-hidden="true">{initialsOf(personName(person))}</span>
              <span className="admin-person-name"><strong dir="auto">{personName(person)}</strong><span className="small muted" dir="ltr">{person.email ?? 'No email'}</span></span>
              <KindBadge person={person} /></span>
            <span className="admin-num" data-label="Projects">{person.project_count}</span>
            <span className="admin-num" data-label="Owns">{person.owned_count}</span>
            <span className="admin-when" data-label="Last active">{formatWhen(person.last_active_at)}{person.guest_ends_at ? <span className="small muted"> · ends {formatDay(person.guest_ends_at)}</span> : null}</span>
          </button></li>)}
      </ul>}
    {list.next && <div className="load-more"><button type="button" className="button" onClick={() => void list.loadMore()} disabled={list.loadingMore}>{list.loadingMore ? 'Loading…' : 'Load more people'}</button></div>}
    {open && <PersonDialog person={open} onClose={() => setOpen(null)} onChanged={() => setRevision(value => value + 1)} />}
  </div>;
}

function AccessList({ rows, label }: { rows: AdminAccessRow[]; label: string }) {
  if (!rows.length) return <p className="admin-empty">No access anywhere.</p>;
  return <ul className="admin-access-list" aria-label={label}>{rows.map(row => <li key={`${row.type}:${row.id}`} className="admin-access-row">
    <Icon name={ACCESS_ICON[row.type]} />
    <span className="admin-access-main"><span className="admin-access-name"><span className="sr-only">{ACCESS_TYPE[row.type]} </span>
      {row.type === 'project' ? <Link href={`/projects/${encodeURIComponent(row.id)}`} dir="auto">{row.name}</Link> : <span dir="auto">{row.name}</span>}
      {row.is_owner && <span className="badge badge-owner">Owner</span>}</span>
      <span className="small muted">{[ACCESS_TYPE[row.type], ROLE_LABEL[row.role], row.invited_by ? `Invited by ${row.invited_by.name}` : null, row.expires_at ? `Ends ${formatDay(row.expires_at)}` : 'Never ends'].filter(Boolean).join(' · ')}</span></span>
  </li>)}</ul>;
}

function PersonDialog({ person, onClose, onChanged }: { person: AdminPerson; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [detail, setDetail] = useState<AdminPersonDetail | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [mode, setMode] = useState<'view' | 'move' | 'remove'>('view');
  const [target, setTarget] = useState<AdminPerson | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    getAdminPerson(person.principal_id, controller.signal).then(value => { setDetail(value); setError(''); }, reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); });
    return () => controller.abort();
  }, [person.principal_id, revision]);
  const shown = detail?.person ?? person;
  const owned = shown.owned_count;
  const locked = shown.is_admin;
  function choose(next: 'move' | 'remove') { setMode(next); setTarget(null); setActionError(''); }

  async function move() {
    if (!target) { setActionError('Choose who receives the projects.'); return; }
    setBusy(true); setActionError('');
    try {
      const { moved } = await transferPersonProjects(shown.principal_id, target.principal_id);
      toast({ message: `${moved} ${moved === 1 ? 'project' : 'projects'} moved to ${personName(target)}.` });
      setMode('view'); setRevision(value => value + 1); onChanged();
    } catch (reason) { setActionError(accessMessage(reason) ?? errorMessage(reason)); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (owned > 0 && !target) { setActionError('They own projects. Choose who receives them first.'); return; }
    setBusy(true); setActionError('');
    try {
      const result = await removePerson(shown.principal_id, owned > 0 ? target?.principal_id ?? null : null);
      const moved = result?.moved ?? 0;
      toast({ message: `${personName(shown)} no longer has access to anything${moved > 0 && target ? `; ${moved} ${moved === 1 ? 'project now belongs' : 'projects now belong'} to ${personName(target)}` : ''}.` });
      onChanged(); onClose();
    } catch (reason) { setActionError(accessMessage(reason) ?? errorMessage(reason)); }
    finally { setBusy(false); }
  }

  const footer = mode === 'view' ? (locked ? undefined : <>
    <button type="button" className="button" onClick={() => choose('move')} disabled={owned === 0} title={owned === 0 ? 'They own no projects' : undefined}><Icon name="arrow" />Move their projects to…</button>
    <button type="button" className="button button-danger" onClick={() => choose('remove')}><Icon name="trash" />Remove from everything</button></>)
    : <>
      <button type="button" className="button" onClick={() => setMode('view')} disabled={busy}>Back</button>
      {mode === 'move' ? <button type="button" className="button button-primary" onClick={() => void move()} disabled={busy || !target}>{busy ? 'Moving…' : target ? `Move ${owned} to ${personName(target)}` : 'Move projects'}</button>
        : <button type="button" className="button button-danger" onClick={() => void remove()} disabled={busy || (owned > 0 && !target)}>{busy ? 'Removing…' : 'Remove from everything'}</button>}
    </>;
  return <ResponsiveModal title={personName(shown)} onClose={onClose} size="lg" busy={busy} className="admin-person-dialog" footer={footer}
    description={<span className="admin-person-sub"><span dir="ltr">{shown.email ?? 'No email'}</span><KindBadge person={shown} /></span>}>
    {mode === 'view' ? <div className="admin-person-body">
      <dl className="admin-stats">
        <div><dt>Projects</dt><dd>{shown.project_count}</dd></div><div><dt>Owns</dt><dd>{owned}</dd></div>
        <div><dt>Last active</dt><dd>{formatWhen(shown.last_active_at)}</dd></div>
        {shown.guest_ends_at && <div><dt>Access ends</dt><dd>{formatDay(shown.guest_ends_at)}</dd></div>}
      </dl>
      {locked && <p className="admin-note"><Icon name="lock" />Admins see and manage everything. They can't be removed or emptied here.</p>}
      {error ? <ErrorNotice message={error} retry={() => setRevision(value => value + 1)} /> : !detail ? <Loading label="Loading their access…" /> : <>
        <h3 className="admin-subtitle">Access</h3>
        <AccessList rows={detail.access} label={`What ${personName(shown)} can open`} />
        <h3 className="admin-subtitle">Recent activity</h3>
        {detail.activity.length ? <ul className="admin-activity" aria-label="Recent activity">{detail.activity.map((item, index) => <li key={`${item.at}-${index}`}>
          <span className="admin-when">{formatWhen(item.at)}</span>
          <span dir="auto">{activityText(item.kind)}{item.project ? <> · {item.project.name}</> : null}{item.presentation ? <> · {item.presentation.title}</> : null}</span></li>)}</ul>
          : <p className="admin-empty">No activity recorded yet.</p>}
      </>}
    </div> : <div className="admin-person-body">
      {mode === 'move' ? <p>Every project {personName(shown)} owns ({owned}) moves to the colleague you choose. They become its owner and are added as a Manager when they are not on it yet. {personName(shown)} keeps their own access.</p>
        : <p>{personName(shown)} loses every membership, folder access, shared presentation and pending invitation at once. {owned > 0 ? `They own ${owned} ${owned === 1 ? 'project' : 'projects'}: choose who receives ${owned === 1 ? 'it' : 'them'}.` : 'They own no projects.'} Their account stays: they can still sign in and start their own projects.</p>}
      {(mode === 'move' || owned > 0) && <PersonPicker exclude={shown.principal_id} value={target} onChange={value => { setTarget(value); setActionError(''); }} label={mode === 'move' ? 'Move their projects to' : 'Who receives their projects'} />}
      {actionError && <p className="form-error" role="alert">{actionError}</p>}
    </div>}
  </ResponsiveModal>;
}

function activityText(kind: string): string {
  const known: Record<string, string> = { project_opened: 'Opened a project', presentation_opened: 'Opened a presentation', signed_in: 'Signed in', joined: 'Joined', access_added: 'Was given access', access_removed: 'Lost access' };
  return known[kind] ?? kind.replace(/_/gu, ' ').replace(/^./u, letter => letter.toUpperCase());
}

/** A Team member to receive projects: search, then pick one. */
function PersonPicker({ exclude, value, onChange, label }: { exclude: string; value: AdminPerson | null; onChange: (value: AdminPerson) => void; label: string }) {
  const ids = useId();
  const [query, setQuery] = useState('');
  const { term } = useLiveSearch(query);
  const list = useLiveResults<AdminPerson>(`pick|${term}`, (cursor, signal) => listAdminPeople({ q: term, kind: 'team', cursor, limit: 20 }, signal));
  const options = list.items.filter(person => person.principal_id !== exclude && isTeamKind(person.kind));
  return <fieldset className="admin-picker">
    <legend id={`${ids}-legend`}>{label}</legend>
    <SearchField label="Search the team" placeholder="Search the team" value={query} onValueChange={setQuery} busy={list.loading} />
    {list.error && <p className="form-error" role="alert">{list.error}</p>}
    {list.initial ? <Loading label="Loading the team…" /> : options.length === 0 ? <p className="admin-empty">No team member matches.</p>
      : <ul className="admin-picker-list" role="radiogroup" aria-labelledby={`${ids}-legend`}>{options.map(person => <li key={person.principal_id}>
        <label className="admin-picker-row" data-checked={value?.principal_id === person.principal_id || undefined}>
          <input type="radio" name={`${ids}-pick`} checked={value?.principal_id === person.principal_id} onChange={() => onChange(person)} />
          <span className="member-avatar" aria-hidden="true">{initialsOf(personName(person))}</span>
          <span className="admin-person-name"><strong dir="auto">{personName(person)}</strong><span className="small muted" dir="ltr">{person.email ?? ''}</span></span>
        </label></li>)}</ul>}
  </fieldset>;
}

function GuestsTab() {
  const list = useLiveResults<AdminGuest>('guests', (cursor, signal) => listAdminGuests(cursor, signal));
  return <div className="admin-guests-tab">
    <p className="small muted admin-lead">Every guest, what they can open, who invited them and when it ends. Guest access always ends; they are warned 3 days before.</p>
    {list.error && <ErrorNotice message={list.error} retry={list.reload} />}
    {list.initial ? <Loading label="Loading guests…" /> : list.items.length === 0 ? <p className="admin-empty">No guests have access right now.</p>
      : <ul className="admin-guest-list" aria-label="Guests">{list.items.map(guest => <li key={guest.principal_id} className="admin-guest">
        <header className="admin-guest-head"><span className="member-avatar" aria-hidden="true">{initialsOf(personName(guest))}</span>
          <span className="admin-person-name"><strong dir="auto">{personName(guest)}</strong><span className="small muted" dir="ltr">{guest.email ?? 'No email'}</span></span>
          <dl className="admin-guest-meta"><div><dt>Last active</dt><dd>{formatWhen(guest.last_active_at)}</dd></div><div><dt>Last opened</dt><dd>{formatWhen(guest.last_opened_at)}</dd></div></dl></header>
        <AccessList rows={guest.access} label={`What ${personName(guest)} can open`} />
      </li>)}</ul>}
    {list.next && <div className="load-more"><button type="button" className="button" onClick={() => void list.loadMore()} disabled={list.loadingMore}>{list.loadingMore ? 'Loading…' : 'Load more guests'}</button></div>}
  </div>;
}
