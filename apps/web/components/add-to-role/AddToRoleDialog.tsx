'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { errorMessage } from '../api';
import { CandidatePortrait } from '../CandidatePortrait';
import { Icon } from '../Icon';
import { useRecentWorkspaces } from '../recent-workspaces';
import { ResponsiveModal } from '../ui/ResponsiveModal';
import { useStoredChoice } from '../ui/useStoredChoice';
import { useToast } from '../ui/Toast';
import { CarryCastOver, type CarryOver } from './CarryCastOver';
import {
  LANE_LABEL, announceCastingChanged, readFits, readPeople, readPicture, readProject, searchProjects, sendMoves, sendUndo,
  type PersonFacts, type ProjectOption,
} from './data';
import {
  addedRows, applyResults, buildMoves, chunks, initialRows, openCount, resetTargets, rowView, selectAllRows, setOverride, setRowSlot, setTarget,
  slotName, summary, toggleSelected, undoMoves, withAdded, type CastingPicture, type FinalPosition, type Fits, type Lane, type PersonIn, type Row,
} from './plan';

/** Add to role (package I, item 10): one popup that sends one or more cast profiles to roles of one project.
 * Each person has their own role/slide; "Set all to…" fills every row (or the ticked ones); several rows can be ticked
 * and sent to one role together. One request saves the batch and one Undo takes it back. People already on a slide
 * cannot be added to it again; being on other slides is shown and allowed. Packages M (carry cast over) and N
 * (project cast panel) open it with their own people and, if they need, a fixed project. */
export interface AddToRoleDialogProps {
  people: readonly PersonIn[];
  /** Side panels in the selection that are not cast profiles (left where they are). */
  skipped?: number;
  /** Who is adding: the last project and role are remembered per person in this browser. */
  actorId: string;
  onClose: () => void;
  /** After each save that added someone. */
  onAdded?: (added: { candidateId: string; assignmentId: string; slotId: string }[], project: ProjectOption) => void;
  /** Offered after success ("Close the added side panels"); panels are never closed without asking. */
  onCloseAdded?: (candidateIds: string[]) => void;
  /** Start in this project (packages M and N: the presentation being edited), and optionally keep it. */
  project?: ProjectOption | null; lockProject?: boolean;
  title?: string; description?: ReactNode; defaultLane?: Lane;
  /** Package M: "Carry cast over" mode. The target is the new slide, so only the people show, none ticked, with
   * Select all; confirming returns the ticked people to the caller (see CarryCastOver). */
  carry?: CarryOver;
}

export function AddToRoleDialog(props: AddToRoleDialogProps) {
  return props.carry ? <CarryCastOver people={props.people} carry={props.carry} onClose={props.onClose} title={props.title} description={props.description} /> : <AddToRoleChooser {...props} />;
}

type Remembered = { project: ProjectOption; roleId: string | null } | null;
function parseRemembered(raw: unknown): Remembered {
  if (typeof raw !== 'string') return null;
  try { const value = JSON.parse(raw) as Remembered; return value && typeof value.project?.id === 'string' ? value : null; } catch { return null; }
}
type Load<T> = { status: 'idle' | 'loading' } | { status: 'ready'; data: T } | { status: 'error'; message: string };

function AddToRoleChooser({ people, skipped = 0, actorId, onClose, onAdded, onCloseAdded, project: given = null, lockProject = false, title, description, defaultLane = 'pool' }: AddToRoleDialogProps) {
  const toast = useToast();
  const [rememberedRaw, remember] = useStoredChoice(`eps:add-to-role:v1:${actorId}`, raw => typeof raw === 'string' ? raw : null);
  const remembered = useMemo(() => parseRemembered(rememberedRaw), [rememberedRaw]);
  const [project, setProject] = useState<ProjectOption | null>(() => given ?? remembered?.project ?? null);
  const [changing, setChanging] = useState(() => !given && !remembered?.project);
  const [rows, setRows] = useState<Row[]>(() => initialRows(people));
  const [pictureState, setPicture] = useState<{ key: string | null; load: Load<CastingPicture> }>({ key: null, load: { status: 'idle' } });
  const [fitsState, setFits] = useState<{ key: string | null; fits: Fits }>({ key: null, fits: {} });
  const [facts, setFacts] = useState<Record<string, PersonFacts>>({});
  const [lane, setLane] = useState<Lane>(defaultLane); const [position, setPosition] = useState<FinalPosition>('auto');
  const [busy, setBusy] = useState(false); const [notice, setNotice] = useState<{ tone: 'error' | 'neutral'; text: string } | null>(null);
  const [batch, setBatch] = useState<{ project: ProjectOption; added: { candidateId: string; assignmentId: string; slotId: string }[] } | null>(null);
  const keys = useRef(new Map<string, string>()); const appliedRole = useRef<string | null>(null);
  const workspaceId = project?.workspaceId ?? null;
  const ids = useMemo(() => rows.map(row => row.candidateId), [rows]);
  const idsKey = ids.join(',');

  // Names and a line of facts for each person (the panel label is used until it arrives).
  useEffect(() => {
    const controller = new AbortController();
    void readPeople(idsKey.split(',').filter(Boolean), controller.signal).then(setFacts).catch(() => undefined);
    return () => controller.abort();
  }, [idsKey]);

  // The chosen project's roles, slides and who is where; then the fits of these people (m38). A read belongs to its
  // request key, so a change of project shows "Reading…" until its own answer arrives.
  const [reload, setReload] = useState(0);
  const requestKey = workspaceId ? `${workspaceId}|${reload}` : null;
  const rememberedRole = useRef<{ projectId: string; roleId: string | null } | null>(null);
  useEffect(() => { rememberedRole.current = remembered ? { projectId: remembered.project.id, roleId: remembered.roleId } : null; }, [remembered]);
  useEffect(() => {
    if (!workspaceId || !requestKey) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const data = await readPicture(workspaceId, controller.signal);
        if (controller.signal.aborted) return;
        setPicture({ key: requestKey, load: { status: 'ready', data } });
        // Repeat batches take one click: the last role used in this project (or its only role) fills every row the
        // first time the project loads, when nobody has a role yet.
        if (appliedRole.current !== workspaceId) {
          appliedRole.current = workspaceId; const last = rememberedRole.current;
          const roleId = last && project?.id === last.projectId ? last.roleId : data.roles.length === 1 ? data.roles[0].id : null;
          if (roleId && data.roles.some(role => role.id === roleId)) setRows(current => current.every(row => !row.slotId) ? setTarget(current, data, { roleId }, false) : current);
        }
        const found = data.roles.some(role => role.filtered) ? await readFits(workspaceId, idsKey.split(',').filter(Boolean), controller.signal) : {};
        if (!controller.signal.aborted) setFits({ key: requestKey, fits: found });
      } catch (error) { if (!controller.signal.aborted) setPicture({ key: requestKey, load: { status: 'error', message: errorMessage(error) } }); }
    })();
    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- project.id travels with workspaceId; the remembered role is read through its ref
  }, [requestKey, idsKey]);
  const picture: Load<CastingPicture> = !requestKey ? { status: 'idle' } : pictureState.key === requestKey ? pictureState.load : { status: 'loading' };
  const fits: Fits = fitsState.key === requestKey ? fitsState.fits : {};
  const ready = picture.status === 'ready' ? picture.data : null;
  const shown = useMemo(() => ready && batch && batch.project.id === project?.id ? withAdded(ready, batch.added) : ready, [ready, batch, project?.id]);

  function chooseProject(next: ProjectOption) {
    setChanging(false); setNotice(null);
    if (next.id === project?.id) return;
    appliedRole.current = null; setProject(next); setRows(current => resetTargets(current));
  }

  const view = shown ? summary(rows, shown, fits) : { text: project ? 'Reading the roles…' : 'Choose a project', ready: 0 };
  const selected = rows.filter(row => row.selected).length;
  const finished = shown !== null && rows.every(row => { const state = rowView(row, shown, fits).state; return state === 'added' || state === 'on_slide'; }) && Boolean(batch?.added.length);

  async function add() {
    if (!shown || !project?.workspaceId || busy) return;
    const { moves, candidates } = buildMoves(rows, shown, fits, lane, position); if (!moves.length) return;
    setBusy(true); setNotice(null);
    const answers: { candidates: string[]; results?: { move: number; status: string; assignment_id?: string | null; slot_id?: string; reason?: string }[]; error?: string }[] = [];
    for (const [index, part] of chunks(moves).entries()) {
      const names = candidates.slice(index * 30, index * 30 + part.length);
      // The same request after an unclear answer keeps its key, so a retry can never add twice.
      const signature = JSON.stringify([project.workspaceId, part]); let key = keys.current.get(signature);
      if (!key) { key = crypto.randomUUID(); keys.current.set(signature, key); }
      try { answers.push({ candidates: names, results: (await sendMoves(project.workspaceId, part, key)).results }); }
      catch (error) { answers.push({ candidates: names, error: errorMessage(error) }); }
    }
    const next = applyResults(rows, answers); setRows(next);
    const added = addedRows(next).filter(item => !batch?.added.some(old => old.assignmentId === item.assignmentId));
    const failed = next.filter(row => row.result && row.result.status !== 'added' && row.result.status !== 'already_on_slide').length;
    if (added.length) {
      const all = [...(batch?.project.id === project.id ? batch.added : []), ...added];
      setBatch({ project, added: all }); onAdded?.(added, project); announceCastingChanged(project.workspaceId);
      // Remember the project and the role most people went to.
      const roles = new Map<string, number>(); for (const item of added) { const role = shown.roles.find(entry => entry.slots.some(slot => slot.id === item.slotId)); if (role) roles.set(role.id, (roles.get(role.id) ?? 0) + 1); }
      remember(JSON.stringify({ project, roleId: [...roles].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null }));
    }
    if (failed) setNotice({ tone: 'error', text: `${added.length ? `${added.length} added. ` : ''}${failed} could not be added; they stay here to try again.` });
    setBusy(false);
  }

  const undo = useCallback(async (current: typeof batch, fromToast = false) => {
    if (!current?.added.length || !current.project.workspaceId) return;
    await sendUndo(current.project.workspaceId, undoMoves(current.added), `undo-${current.added.map(item => item.assignmentId).join('').slice(0, 40)}-${current.added.length}`);
    announceCastingChanged(current.project.workspaceId);
    if (!fromToast) { setBatch(null); setRows(rowsNow => rowsNow.map(row => row.result?.status === 'added' ? { ...row, result: null } : row)); setReload(value => value + 1); }
  }, []);
  async function undoHere() {
    setBusy(true); setNotice(null);
    try { await undo(batch); setNotice({ tone: 'neutral', text: 'Undone. Nobody from this batch is on those slides now.' }); }
    catch (error) { setNotice({ tone: 'error', text: `Undo failed: ${errorMessage(error)}` }); }
    finally { setBusy(false); }
  }
  /** Closing after an add keeps one Undo for the whole batch in a toast. */
  function close() {
    if (busy) return;
    const current = batch;
    if (current?.added.length) {
      const roleCount = new Set(current.added.map(item => item.slotId)).size;
      toast({ message: `Added ${current.added.length} ${current.added.length === 1 ? 'person' : 'people'} to ${roleCount === 1 ? 'a slide' : `${roleCount} slides`} in ${current.project.name}.`,
        action: { label: 'Undo', onSelect: async () => { try { await undo(current, true); toast({ message: 'Undone.' }); } catch (error) { toast({ message: `Undo failed: ${errorMessage(error)}`, tone: 'error' }); } } } });
    }
    onClose();
  }

  const heading = title ?? `Add ${rows.length} ${rows.length === 1 ? 'cast member' : 'cast'} to ${rows.length === 1 ? 'a role' : 'roles'}`;
  const skippedNote = skipped ? `${skipped} ${skipped === 1 ? 'panel is' : 'panels are'} not a cast profile and ${skipped === 1 ? 'was' : 'were'} left as ${skipped === 1 ? 'it is' : 'they are'}.` : null;
  const laneHref = (target: ProjectOption) => `/projects/${encodeURIComponent(target.id)}/casting/${encodeURIComponent(target.workspaceId ?? '')}/${lane === 'pool' ? 'shortlist' : lane === 'picked' ? 'selection' : 'final'}`;

  const footer = finished && batch ? <>
    <button type="button" className="button" onClick={() => void undoHere()} disabled={busy}><Icon name="history" />Undo</button>
    {onCloseAdded && <button type="button" className="button" disabled={busy} onClick={() => { onCloseAdded(batch.added.map(item => item.candidateId)); close(); }}>Close the added side panels</button>}
    <button type="button" className="button button-primary" onClick={close} disabled={busy}>Done</button>
  </> : <>
    <p className="atr-summary" aria-live="polite">{view.text}</p>
    {batch?.added.length ? <button type="button" className="button" onClick={() => void undoHere()} disabled={busy}><Icon name="history" />Undo {batch.added.length}</button> : null}
    <button type="button" className="button" onClick={close} disabled={busy}>{batch?.added.length ? 'Close' : 'Cancel'}</button>
    <button type="button" className="button button-primary" onClick={() => void add()} disabled={busy || !view.ready}>
      {busy ? 'Adding…' : <><Icon name="user-plus" />{view.ready ? `Add ${view.ready}` : 'Add'}</>}</button>
  </>;

  return <ResponsiveModal title={heading} description={description ?? skippedNote ?? undefined} onClose={close} size="lg" busy={busy} className="atr" footer={footer}>
    {finished && batch && shown ? <Done batch={batch} rows={rows} picture={shown} lane={lane} href={laneHref(batch.project)} onOpen={close} />
      : <>
        <section className="atr-section atr-destination" aria-label="Destination">
          <ProjectField project={project} changing={changing && !lockProject} locked={lockProject} onChange={() => setChanging(true)} onCancel={project ? () => setChanging(false) : undefined}
            onChoose={chooseProject} remembered={remembered?.project ?? null} />
          {project && !project.workspaceId && <p className="atr-note" role="status">This project has no presentation yet. Start one from the project first.</p>}
          {picture.status === 'loading' && <p className="atr-note" role="status">Reading the roles…</p>}
          {picture.status === 'error' && <p className="atr-note atr-note-error" role="alert">{picture.message} <button type="button" className="button button-small" onClick={() => setReload(value => value + 1)}>Try again</button></p>}
          {shown && !shown.roles.length && <p className="atr-note" role="status">This presentation has no roles with slides yet. Add roles from its brief first.</p>}
          {shown && shown.roles.length > 0 && <RolePicker picture={shown} rows={rows} fits={fits} selected={selected}
            onPick={roleId => setRows(current => setTarget(current, shown, { roleId }))} />}
        </section>
        {shown && shown.roles.length > 0 && <>
          <PeopleList rows={rows} picture={shown} fits={fits} facts={facts}
            onSlot={(candidateId, slotId) => setRows(current => setRowSlot(current, candidateId, slotId))}
            onOverride={(candidateId, value) => setRows(current => setOverride(current, candidateId, value))}
            onToggle={candidateId => setRows(current => toggleSelected(current, candidateId))}
            onToggleAll={value => setRows(current => selectAllRows(current, value))} />
          <LanePicker lane={lane} position={position} onLane={setLane} onPosition={setPosition} />
        </>}
        {notice && <p className={`atr-note${notice.tone === 'error' ? ' atr-note-error' : ''}`} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
      </>}
  </ResponsiveModal>;
}

/** Project: the chosen one with Change, or a search with the last used and recently opened projects first. */
function ProjectField({ project, changing, locked, remembered, onChange, onCancel, onChoose }: {
  project: ProjectOption | null; changing: boolean; locked: boolean; remembered: ProjectOption | null;
  onChange: () => void; onCancel?: () => void; onChoose: (project: ProjectOption) => void;
}) {
  const recent = useRecentWorkspaces(); const listId = useId(); const inputId = useId();
  const [text, setText] = useState(''); const [found, setFound] = useState<ProjectOption[] | null>(null); const [error, setError] = useState('');
  const [active, setActive] = useState(0); const [opening, setOpening] = useState<string | null>(null);
  useEffect(() => {
    if (!changing) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => { void searchProjects(text, controller.signal).then(rows => { setFound(rows); setError(''); }).catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); }); }, text ? 150 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [text, changing]);
  if (!changing && project) return <div className="atr-project">
    <span className="atr-project-icon" aria-hidden="true"><Icon name="brief" /></span>
    <span className="atr-project-text"><span className="atr-eyebrow">Project</span><strong>{project.name}</strong>{project.client && <small>{project.client}</small>}</span>
    {!locked && <button type="button" className="button button-small" onClick={onChange}>Change</button>}
  </div>;
  // Recent first (the last one used here, then the presentations opened lately), then the search results.
  const query = text.trim().toLowerCase();
  const recents: ProjectOption[] = [];
  if (remembered) recents.push(remembered);
  for (const item of recent) if (!recents.some(row => row.id === item.projectId)) recents.push({ id: item.projectId, name: item.name, client: null, workspaceId: item.workspaceId, canEdit: true });
  const matching = recents.filter(row => !query || row.name.toLowerCase().includes(query));
  const options = [...matching.map(row => ({ row, recent: true })), ...(found ?? []).filter(row => !matching.some(item => item.id === row.id)).map(row => ({ row, recent: false }))];
  const pick = async (row: ProjectOption, recentRow: boolean) => {
    if (!recentRow) { onChoose(row); return; }
    // Recent entries come from this browser: read the project so its access and presentation are current.
    setOpening(row.id);
    try { onChoose(await readProject(row.id)); } catch (reason) { setError(errorMessage(reason)); } finally { setOpening(null); }
  };
  const usable = (row: ProjectOption) => Boolean(row.workspaceId) && row.canEdit;
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setActive(at => Math.max(0, Math.min(options.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))); }
    if (event.key === 'Enter') { event.preventDefault(); const option = options[active]; if (option && usable(option.row)) void pick(option.row, option.recent); }
  }
  return <div className="atr-project-search">
    <label className="atr-eyebrow" htmlFor={inputId}>Project</label>
    <div className="atr-search-row">
      <span className="atr-search-field"><Icon name="search" />
        <input id={inputId} type="search" autoFocus value={text} placeholder="Search projects" role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={options[active] ? `${listId}-${options[active].row.id}` : undefined} onChange={event => { setText(event.target.value); setActive(0); }} onKeyDown={keys} /></span>
      {onCancel && <button type="button" className="button button-small" onClick={onCancel}>Keep {project?.name}</button>}
    </div>
    <ul id={listId} className="atr-project-list" role="listbox" aria-label="Projects">
      {options.map(({ row, recent: isRecent }, index) => {
        const reason = !row.workspaceId ? 'No presentation yet' : !row.canEdit ? 'View only' : null;
        return <li key={row.id} id={`${listId}-${row.id}`} role="option" aria-selected={index === active} aria-disabled={reason ? 'true' : undefined} data-active={index === active || undefined}
          onMouseEnter={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => { if (!reason) void pick(row, isRecent); }}>
          <Icon name={isRecent ? 'clock' : 'brief'} /><span className="atr-project-name">{row.name}{row.client && <small>{row.client}</small>}</span>
          {opening === row.id ? <small>Opening…</small> : reason ? <small>{reason}</small> : isRecent ? <small>Recent</small> : null}
        </li>;
      })}
      {found === null && !error && <li className="atr-project-empty" role="presentation">Searching…</li>}
      {found !== null && !options.length && <li className="atr-project-empty" role="presentation">No project matches “{text}”.</li>}
    </ul>
    {error && <p className="atr-note atr-note-error" role="alert">{error}</p>}
  </div>;
}

/** The project's roles as cards: slides, open slides and the role's cast filters, so fit shows at a glance. A card
 * sends everyone (or the ticked rows) to that role, each to their own default slide of it. */
function RolePicker({ picture, rows, fits, selected, onPick }: { picture: CastingPicture; rows: readonly Row[]; fits: Fits; selected: number; onPick: (roleId: string) => void }) {
  return <div className="atr-roles">
    <p className="atr-eyebrow">{selected ? `Set ${selected} selected to…` : 'Set all to…'}</p>
    <div className="atr-role-grid">
      {picture.roles.map(role => {
        const open = openCount(picture, role); const slides = role.slots.length;
        const known = rows.filter(row => fits[row.candidateId]?.[role.id]); const fitting = known.filter(row => fits[row.candidateId]?.[role.id]?.fits).length;
        const using = rows.filter(row => role.slots.some(slot => slot.id === row.slotId)).length;
        return <button key={role.id} type="button" className="atr-role" data-using={using > 0 || undefined} onClick={() => onPick(role.id)}
          aria-label={`${selected ? `Set ${selected} selected` : 'Set all'} to ${role.name}: ${slides} ${slides === 1 ? 'slide' : 'slides'}, ${open} open${role.filterSummary ? `, filters ${role.filterSummary}` : ''}`}>
          <strong>{role.name}</strong>
          <span className="atr-role-meta">{slides} {slides === 1 ? 'slide' : 'slides'} · {open} open{using ? ` · ${using} chosen` : ''}</span>
          {role.filterSummary && <span className="atr-role-filters"><Icon name="filter" />{role.filterSummary}</span>}
          {role.filtered && known.length > 0 && <span className="atr-role-fit" data-all={fitting === rows.length || undefined}>{fitting} of {rows.length} fit</span>}
        </button>;
      })}
    </div>
  </div>;
}

/** One row per person, each with its own role/slide. Ticked rows take the next role card together. Arrow keys move
 * between the rows (the same control in the next row). */
function PeopleList({ rows, picture, fits, facts, onSlot, onOverride, onToggle, onToggleAll }: {
  rows: readonly Row[]; picture: CastingPicture; fits: Fits; facts: Record<string, PersonFacts>;
  onSlot: (candidateId: string, slotId: string | null) => void; onOverride: (candidateId: string, value: boolean) => void;
  onToggle: (candidateId: string) => void; onToggleAll: (value: boolean) => void;
}) {
  const open = rows.filter(row => row.result?.status !== 'added'); const ticked = open.filter(row => row.selected).length;
  function keys(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const target = event.target as HTMLElement; if (target.tagName === 'SELECT') return;
    const column = target.dataset.col; const row = target.closest<HTMLElement>('[data-row]'); if (!column || !row) return;
    const list = [...event.currentTarget.querySelectorAll<HTMLElement>(`[data-col="${column}"]:not(:disabled)`)];
    const at = list.indexOf(target); const next = list[at + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) { event.preventDefault(); next.focus(); }
  }
  return <section className="atr-section" aria-label="People">
    <div className="atr-people-head">
      <label className="atr-check"><input type="checkbox" checked={ticked > 0 && ticked === open.length} ref={node => { if (node) node.indeterminate = ticked > 0 && ticked < open.length; }}
        disabled={!open.length} onChange={event => onToggleAll(event.target.checked)} /><span>{ticked ? `${ticked} selected` : 'Select people to send several to one role'}</span></label>
    </div>
    <ul className="atr-people" onKeyDown={keys}>
      {rows.map(row => {
        const view = rowView(row, picture, fits); const person = facts[row.candidateId]; const name = person?.name ?? row.name ?? 'Unnamed person';
        const doneRow = view.state === 'added';
        return <li key={row.candidateId} data-row={row.candidateId} className="atr-person" data-state={view.state} data-selected={row.selected || undefined}>
          <input type="checkbox" className="atr-person-check" data-col="check" checked={row.selected} disabled={doneRow} onChange={() => onToggle(row.candidateId)} aria-label={`Select ${name}`} />
          <span className="atr-person-photo"><CandidatePortrait candidateId={row.candidateId} name={name} /></span>
          <span className="atr-person-text">
            <strong>{name}</strong>
            {person?.line && <small>{person.line}</small>}
            {view.elsewhere && <small className="atr-person-elsewhere"><Icon name="slides" />In this presentation · {view.elsewhere}</small>}
          </span>
          <span className="atr-person-target">
            <select data-col="slot" aria-label={`Role for ${name}`} value={row.slotId ?? ''} disabled={doneRow} onChange={event => onSlot(row.candidateId, event.target.value || null)}>
              <option value="">Choose a role…</option>
              {picture.roles.map(role => <optgroup key={role.id} label={role.name}>
                {role.slots.map(slot => { const here = picture.onSlots.get(row.candidateId)?.has(slot.id) ?? false;
                  return <option key={slot.id} value={slot.id} disabled={here && slot.id !== row.slotId}>{slotName(role, slot)}{slot.hidden ? ' (hidden slide)' : ''}{here ? ' · on this slide' : ''}</option>; })}
              </optgroup>)}
            </select>
            <RowStatus view={view} name={name} override={row.override} onOverride={value => onOverride(row.candidateId, value)} />
          </span>
        </li>;
      })}
    </ul>
  </section>;
}

function RowStatus({ view, name, override, onOverride }: { view: ReturnType<typeof rowView>; name: string; override: boolean; onOverride: (value: boolean) => void }) {
  const fitNote = view.state === 'unfit' || override;
  return <span className="atr-status" data-state={view.state}>
    {view.state === 'added' && <span className="atr-chip atr-chip-done"><Icon name="check" />Added</span>}
    {view.state === 'on_slide' && <span className="atr-chip atr-chip-muted">Already on this slide</span>}
    {view.state === 'failed' && <span className="atr-chip atr-chip-error" role="alert">{view.note}</span>}
    {fitNote && view.role && <label className="atr-override">
      <input type="checkbox" data-col="override" checked={override} onChange={event => onOverride(event.target.checked)} aria-label={`Add ${name} to ${view.role.name} anyway`} />
      <span>{override ? 'Adding anyway' : (view.note ?? "Doesn't fit the role's filters")}{!override && <b> · Add anyway</b>}</span>
    </label>}
  </span>;
}

/** New choices land in the Selection (everyone). Optionally straight into the Shortlist, or Final as Main or Backup. */
function LanePicker({ lane, position, onLane, onPosition }: { lane: Lane; position: FinalPosition; onLane: (lane: Lane) => void; onPosition: (position: FinalPosition) => void }) {
  return <section className="atr-section atr-lane" aria-label="Lane">
    <div className="atr-lane-row">
      <span className="atr-eyebrow">Add to</span>
      <div className="segmented" role="radiogroup" aria-label="Lane">
        {(['pool', 'picked', 'final'] as const).map(item => <button key={item} type="button" role="radio" aria-checked={lane === item} aria-pressed={lane === item} onClick={() => onLane(item)}>
          {item === 'pool' ? LANE_LABEL.pool : `${LANE_LABEL.pool} + ${LANE_LABEL[item]}`}</button>)}
      </div>
      {lane === 'final' && <div className="segmented" role="radiogroup" aria-label="Main or Backup">
        {(['auto', 'main', 'backup'] as const).map(item => <button key={item} type="button" role="radio" aria-checked={position === item} aria-pressed={position === item} onClick={() => onPosition(item)}>
          {item === 'auto' ? 'Main if none, else Backup' : item === 'main' ? 'Main' : 'Backup'}</button>)}
      </div>}
    </div>
    <p className="atr-hint">{lane === 'pool' ? `Everyone starts in the ${LANE_LABEL.pool}. Star them later to move them up.`
      : lane === 'picked' ? `Also picked for the ${LANE_LABEL.picked}.` : `Also in ${LANE_LABEL.final}${position === 'auto' ? ': Main when the slide has none, else Backup' : ` as ${position === 'main' ? 'Main' : 'Backup'}`}.`}</p>
  </section>;
}

function Done({ batch, rows, picture, lane, href, onOpen }: { batch: { project: ProjectOption; added: { candidateId: string; slotId: string }[] }; rows: readonly Row[]; picture: CastingPicture; lane: Lane; href: string; onOpen: () => void }) {
  const by = new Map<string, number>();
  for (const item of batch.added) { const role = picture.roles.find(entry => entry.slots.some(slot => slot.id === item.slotId)); if (role) by.set(role.name, (by.get(role.name) ?? 0) + 1); }
  const skipped = rows.filter(row => row.result?.status === 'already_on_slide' || (!row.result && row.slotId)).length;
  return <div className="atr-done" role="status">
    <span className="atr-done-mark" aria-hidden="true"><Icon name="check" /></span>
    <h3>Added {batch.added.length} {batch.added.length === 1 ? 'person' : 'people'}</h3>
    <p>{[...by].map(([name, n]) => `${n} to ${name}`).join(', ')} · in the {LANE_LABEL[lane]}{lane !== 'pool' ? ` and ${LANE_LABEL.pool}` : ''} of {batch.project.name}.</p>
    {skipped > 0 && <p className="atr-hint">{skipped} {skipped === 1 ? 'was' : 'were'} already on that slide and left as {skipped === 1 ? 'they were' : 'they were'}.</p>}
    <Link className="button button-small" href={href} onClick={onOpen}>Open the presentation<Icon name="arrow" /></Link>
  </div>;
}
