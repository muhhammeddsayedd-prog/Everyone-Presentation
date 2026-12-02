'use client';

import { createContext, useContext, useEffect, useMemo, useState, type CSSProperties, type DragEvent, type KeyboardEvent } from 'react';
import type { CandidateFacts, LibraryCandidate, WorkspaceCandidateAdded } from '@eps/domain';
import type { Assignment } from '../../../../packages/domain/src/casting-types';
import { api, errorMessage, type Actor } from '../api';
import { CandidateDetailView } from '../CandidateDetailView';
import { CandidatePortrait } from '../CandidatePortrait';
import { Icon } from '../Icon';
import { useConfirm } from '../ui/Confirm';
import { WorkspaceCandidatesView } from '../WorkspaceCandidatesView';
import type { StagePage } from '../workspace/stage-pages';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { addPerson, movePerson, removePerson, reorderSlot, setPosition, setShortlist, type CastingContext } from './casting-ops';
import { useCommands, type Command } from './commands';
import { fitView, partitionByFit, poolPicture, rolesFitKey, usePoolProfiles, useRoleFits, type FitMap, type FitView } from './cast-people';
import { RoleEditor } from '../RoleEditor';
import { hasRoleCastFilters, parseRoleFit, roleFilterSummary, roleFitReason } from '../../../../packages/domain/src/role-cast-filters';
import type { Role } from '../../../../packages/domain/src/specs-types';
import { plusCell, type PersonTarget, type Rect } from './hit-map';
import { Popover } from './Popover';
import { SideSheet } from './SideSheet';
import { DRAG_TYPE, SlideEditor, type LayerContext } from './SlideEditor';

type Position = 'main' | 'option' | 'backup';
const CAST_SHORTCUTS = [{ keys: 'Enter', does: 'Open the selected person’s actions' }, { keys: 'M  ·  O  ·  B', does: 'Make the selected person Main, Option or Backup' },
  { keys: 'S', does: 'Star / unstar for the Shortlist' }, { keys: 'Alt ←  ·  Alt →', does: 'Move the person earlier / later on the slide' }, { keys: 'Delete', does: 'Remove from this slot (asks first)' }, { keys: 'Esc', does: 'Close the actions' }];
const WORD: Record<Position, string> = { main: 'Main', option: 'Option', backup: 'Backup' };
const encode = encodeURIComponent;
const box = (rect: Rect): CSSProperties => ({ left: rect.x, top: rect.y, width: rect.w, height: rect.h });
const slotOf = (page: StagePage) => page.kind === 'detail' || page.kind === 'pending' ? (page.slides ?? [page.slide]).find(slide => slide?.slot_id)?.slot_id ?? null : null;

/** m38: how project people fit each role, read from the server, plus the role requirements sheet. */
interface FitState { fits: FitMap; ready: boolean; roles: readonly Role[]; openRequirements: (roleId: string) => void }
const FitContext = createContext<FitState | null>(null);
function useFit() { return useContext(FitContext)!; }
type Confirm = ReturnType<typeof useConfirm>;
/** Asks before placing someone who does not fit; resolves to the override flag, or null when the producer cancels. */
async function confirmFit(confirm: Confirm, view: FitView, name: string, role: Pick<Role, 'name'> | null | undefined): Promise<boolean | null> {
  if (view.fits !== false) return false;
  const ok = await confirm({ title: `${name} doesn’t fit ${role?.name || 'this role'}`, description: <>{view.reason}. <br />Place them anyway? The slide keeps a “Doesn’t fit” mark in the editor.</>,
    confirmLabel: 'Place anyway', cancelLabel: 'Cancel' });
  return ok ? true : null;
}

/** Cast mode: casting happens on the pages. Every slot page shows its people as cards with their actions, plus an
 * edit-only "+" card; people not on any slide are in the People sheet. */
export function CastMode({ workspaceId, projectId, actor, storageOrigin, onWorkspaceChanged }: { workspaceId: string; projectId: string; actor: Actor; storageOrigin?: string; onWorkspaceChanged: () => void }) {
  const draft = useWorkspaceDraft(); const commands = useCommands(); const confirm = useConfirm();
  const [sheet, setSheet] = useState(false); const [profile, setProfile] = useState<string | null>(null); const [requirements, setRequirements] = useState<string | null>(null);
  const context: CastingContext = { workspaceId, output: draft?.output ?? 'selection' };
  const source = draft?.source;
  const roles = useMemo(() => source?.roles ?? [], [source?.roles]);
  const poolCandidates = useMemo(() => (source?.pool ?? []).map(item => item.candidate_id), [source?.pool]);
  const { fits, ready } = useRoleFits(workspaceId, poolCandidates, rolesFitKey(roles));
  const fitState: FitState = { fits, ready, roles, openRequirements: setRequirements };
  const requirementsRole = requirements ? roles.find(role => role.id === requirements) ?? null : null;
  const candidateOf = (poolId: string) => source?.pool.find(item => item.id === poolId)?.candidate_id ?? '';
  const assignments = useMemo(() => new Map((source?.assignments ?? []).map(row => [row.id, row])), [source?.assignments]);
  const slots = useMemo(() => new Map((source?.slots ?? []).map(row => [row.id, row])), [source?.slots]);
  const drop = {
    accepts: (page: StagePage) => slotOf(page) !== null,
    onDrop: (page: StagePage, payload: string) => {
      const data = JSON.parse(payload) as { assignmentId?: string; poolId?: string; name?: string }; const target = slotOf(page);
      if (data.poolId) { const to = target && slots.get(target); if (!to) return; const poolId = data.poolId; const name = data.name ?? 'This person'; const role = roles.find(item => item.id === to.role_id);
        void confirmFit(confirm, fitView(fits, candidateOf(poolId), role), name, role).then(override => { if (override !== null) void commands.run(addPerson(context, to.role_id, to.id, poolId, 'option', name, to.label, override)); }); return; }
      const row = data.assignmentId ? assignments.get(data.assignmentId) : undefined;
      const from = row && slots.get(row.slot_id); const to = target && slots.get(target);
      if (!row || !from || !to || from.id === to.id) return;
      const name = nameOf(row); const role = roles.find(item => item.id === to.role_id);
      // Moving within the same role needs no new check; another role's requirements are checked first.
      const view = from.role_id === to.role_id ? { fits: null, reason: '' } : fitView(fits, candidateOf(row.workspace_candidate_id), role);
      void confirmFit(confirm, view, name, role).then(override => { if (override !== null) void commands.run(movePerson(context, { roleId: from.role_id, assignment: row, slotLabel: from.label }, { roleId: to.role_id, slotId: to.id, slotLabel: to.label, override }, name)); });
    },
  };
  function nameOf(row: Assignment) { const pool = source?.pool.find(item => item.id === row.workspace_candidate_id); return (pool && source?.candidates[pool.candidate_id]?.facts.name) || 'This person'; }
  return <FitContext.Provider value={fitState}>
    <SlideEditor modeLabel="Cast" drop={drop} hint="Click a person for actions · + or the tray adds people · drag onto a slide to move them"
      badge={page => page.kind === 'pending' ? 'Open' : undefined} shortcuts={CAST_SHORTCUTS}
      below={({ page }) => <PeopleTray page={page} context={context} onPeople={() => setSheet(true)} />}
      railFooter={<button type="button" className="se-rail-action" onClick={() => setSheet(true)}><Icon name="people" />People &amp; uploads</button>}
      layer={layer => <CastLayer key={slotOf(layer.page) ?? layer.page.key} layer={layer} context={context} onProfile={setProfile} onPeople={() => setSheet(true)} />} />
    {sheet && <SideSheet mode="Cast" icon="people" title="People in this project" description="Upload, choose from the Cast Library or add someone manually. Drag is on the slides." onClose={() => { setSheet(false); draft?.refresh(true); }}>
      <WorkspaceCandidatesView workspaceId={workspaceId} projectId={projectId} actor={actor} storageOrigin={storageOrigin} onDirtyChange={() => undefined} onWorkspaceChanged={() => { onWorkspaceChanged(); draft?.refresh(); }} onOpenProfile={setProfile} />
    </SideSheet>}
    {/* Keyed by person: opening another profile brings the sheet to the front of the stack. */}
    {profile && <SideSheet key={profile} mode="Cast" icon="people" title="Profile" description="Facts here are Cast Library facts, shared with every project." onClose={() => { setProfile(null); draft?.refresh(true); }}>
      <CandidateDetailView candidateId={profile} actor={actor} onDirtyChange={() => undefined} />
    </SideSheet>}
    {requirementsRole && <SideSheet mode="Cast" icon="edit" title={`Role · ${requirementsRole.name}`} description="Who fits this role. The cast lists update as soon as the change saves." onClose={() => { setRequirements(null); draft?.refresh(true); }}>
      <RoleEditor role={requirementsRole} canWrite={commands.canWrite && !commands.busy} onSaved={() => draft?.refresh()} onArchived={() => { setRequirements(null); onWorkspaceChanged(); draft?.refresh(true); }}
        onWorkspaceChanged={() => { onWorkspaceChanged(); draft?.refresh(); }} onDirtyChange={() => undefined} onReload={() => draft?.refresh(true)} />
    </SideSheet>}
  </FitContext.Provider>;
}

function CastLayer({ layer, context, onProfile, onPeople }: { layer: LayerContext; context: CastingContext; onProfile: (candidateId: string) => void; onPeople: () => void }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const confirm = useConfirm(); const fit = useFit();
  const source = draft.source!; const { page, targets, stage } = layer;
  const [selected, setSelected] = useState<string | null>(null); const [picking, setPicking] = useState(false); const [moving, setMoving] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const slotId = slotOf(page); const slot = slotId ? source.slots.find(row => row.id === slotId) ?? null : null;
  if (!slot || !targets) return null;
  const row = (target: PersonTarget) => target.slide.assignment_id ? source.assignments.find(item => item.id === target.slide.assignment_id) ?? null : null;
  const name = (target: PersonTarget) => target.slide.fields.name_or_id && !/^not provided$/iu.test(target.slide.fields.name_or_id) ? target.slide.fields.name_or_id : 'Unnamed person';
  const people = targets.people.filter(target => target.slide.slot_id === slot.id);
  const chosen = people.find(target => target.slide.assignment_id === selected) ?? null;
  const plus = targets.pending ?? plusCell(people, stage.width);
  const subtitle = targets.fields.find(field => field.field === 'presentation.subtitle')?.rect ?? null;
  const fallback = !plus && subtitle ? { x: subtitle.x + subtitle.w + 12, y: subtitle.y + subtitle.h / 2 - 16, w: 150, h: 32 } : null;
  const slotOrder = source.assignments.filter(item => item.slot_id === slot.id).sort((a, b) => a.sort_order - b.sort_order).map(item => item.id);
  function reorder(dragged: string, before: string) {
    const after = slotOrder.filter(id => id !== dragged); const at = after.indexOf(before); if (at < 0) return;
    after.splice(at, 0, dragged); if (after.join() !== slotOrder.join()) void commands.run(reorderSlot(context, slot!.id, slotOrder, after));
  }
  function keys(event: KeyboardEvent<HTMLButtonElement>, target: PersonTarget) {
    const id = target.slide.assignment_id; if (!id) return;
    if (event.key === 'Escape') { setSelected(null); return; }
    const assignment = row(target);
    if (assignment && !event.altKey && !event.ctrlKey && !event.metaKey && commands.canWrite && !commands.busy) {
      const key = event.key.toLowerCase(); const wanted = key === 'm' ? 'main' : key === 'o' ? 'option' : key === 'b' ? 'backup' : null;
      if (wanted) { event.preventDefault(); setSelected(id); if (assignment.position !== wanted) void commands.run(setPosition(context, slot!.role_id, assignment, wanted, name(target))); return; }
      if (key === 's') { event.preventDefault(); void commands.run(setShortlist(context, assignment, !assignment.shortlist_included, name(target))); return; }
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); void removeWithConfirm(assignment, target); return; }
    }
    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault(); const at = slotOrder.indexOf(id); const next = at + (event.key === 'ArrowLeft' ? -1 : 1);
      if (at < 0 || next < 0 || next >= slotOrder.length) return; const after = [...slotOrder]; after.splice(at, 1); after.splice(next, 0, id);
      void commands.run(reorderSlot(context, slot!.id, slotOrder, after));
    }
  }
  const editable = commands.canWrite;
  async function removeWithConfirm(assignment: Assignment, target: PersonTarget) {
    if (await confirm({ title: `Remove ${name(target)} from ${slot!.label}?`, description: 'They stay in the project and the Cast Library. You can undo this.', confirmLabel: 'Remove from slot', danger: true })) { setSelected(null); void commands.run(removePerson(context, slot!.role_id, assignment, name(target), slot!.label)); }
  }
  // Project people dragged from the tray land on this slot as Option.
  const acceptPerson = (event: DragEvent) => { if (event.dataTransfer.types.includes(DRAG_TYPE)) event.preventDefault(); };
  const role = fit.roles.find(item => item.id === slot.role_id);
  const candidateOf = (poolId: string | undefined) => source.pool.find(item => item.id === poolId)?.candidate_id ?? '';
  const dropPerson = (event: DragEvent) => { const payload = event.dataTransfer.getData(DRAG_TYPE); if (!payload) return; const data = JSON.parse(payload) as { poolId?: string; name?: string };
    if (data.poolId) { event.preventDefault(); const poolId = data.poolId; const label = data.name ?? 'This person';
      void confirmFit(confirm, fitView(fit.fits, candidateOf(poolId), role), label, role).then(override => { if (override !== null) void commands.run(addPerson(context, slot!.role_id, slot!.id, poolId, 'option', label, slot!.label, override)); }); } };
  return <>
    {editable && <div className="se-drop-zone" aria-hidden="true" onDragOver={acceptPerson} onDrop={dropPerson} />}
    {people.map(target => {
      const id = target.slide.assignment_id; const assignment = row(target); const label = `${name(target)}${target.slide.position ? `, ${WORD[target.slide.position]}` : ''}`;
      return <button key={target.source} type="button" className="se-hit se-card" style={box(target.card)} aria-label={`${label}. Open actions`} aria-pressed={selected === id}
        data-drop={dragOver === id || undefined} draggable={editable && Boolean(assignment)}
        onClick={() => { setSelected(selected === id ? null : id); setPicking(false); setMoving(null); }} onKeyDown={event => keys(event, target)}
        onDragStart={(event: DragEvent) => { if (!assignment) return; event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ assignmentId: assignment.id, slotId: slot.id })); event.dataTransfer.effectAllowed = 'move'; setSelected(null); }}
        onDragOver={(event: DragEvent) => { if (!event.dataTransfer.types.includes(DRAG_TYPE) || !id) return; event.preventDefault(); setDragOver(id); }}
        onDragLeave={() => setDragOver(null)}
        onDrop={(event: DragEvent) => { setDragOver(null); const payload = event.dataTransfer.getData(DRAG_TYPE); if (!payload || !id) return; event.preventDefault();
          const data = JSON.parse(payload) as { assignmentId: string; slotId: string }; if (data.slotId === slot.id && data.assignmentId !== id) reorder(data.assignmentId, id); }} />;
    })}
    {people.map(target => { const assignment = row(target); const view = assignment ? fitView(fit.fits, candidateOf(assignment.workspace_candidate_id), role) : null;
      return view?.fits === false ? <span key={`nofit:${target.source}`} className="se-nofit" style={{ left: target.card.x + 8, top: target.card.y + 8 }} title={view.reason}>Doesn’t fit</span> : null; })}
    {editable && (plus || fallback) && <button type="button" className={`se-hit ${plus ? 'se-plus' : 'se-plus-pill'}`} style={box((plus ?? fallback)!)} aria-label={`Add person to ${slot.label}`} aria-expanded={picking}
      onClick={() => { setPicking(!picking); setSelected(null); setMoving(null); }}><span aria-hidden="true">+</span><span className="se-plus-label">Add person</span></button>}
    {chosen && <CardToolbar target={chosen} stage={stage} assignment={row(chosen)} name={name(chosen)} slotLabel={slot.label} roleId={slot.role_id} context={context}
      onProfile={() => { const pool = source.pool.find(item => item.id === row(chosen)?.workspace_candidate_id); if (pool) onProfile(pool.candidate_id); }}
      onMove={() => setMoving(chosen.slide.assignment_id)}
      onRemove={assignment => { void removeWithConfirm(assignment, chosen); }} />}
    {picking && (plus || fallback) && <Popover anchor={(plus ?? fallback)!} bounds={stage} label={`Add person to ${slot.label}`} onClose={() => setPicking(false)} width={420}>
      <PeoplePicker context={context} roleId={slot.role_id} slotId={slot.id} slotLabel={slot.label} onDone={() => setPicking(false)} onPeople={onPeople} />
    </Popover>}
    {moving && chosen && <Popover anchor={chosen.card} bounds={stage} label={`Move ${name(chosen)}`} onClose={() => setMoving(null)} width={360}>
      <MovePicker deck={layer} assignment={row(chosen)!} name={name(chosen)} fromLabel={slot.label} fromRole={slot.role_id} context={context} onDone={() => { setMoving(null); setSelected(null); }} />
    </Popover>}
  </>;
}

function CardToolbar({ target, stage, assignment, name, slotLabel, roleId, context, onProfile, onMove, onRemove }: {
  target: PersonTarget; stage: { width: number; height: number }; assignment: Assignment | null; name: string; slotLabel: string; roleId: string; context: CastingContext;
  onProfile: () => void; onMove: () => void; onRemove: (assignment: Assignment) => void;
}) {
  const commands = useCommands(); const width = 404;
  if (!assignment) return null;
  const top = target.card.y - 52 >= -40 ? target.card.y - 52 : target.card.y + target.card.h + 8;
  const left = Math.max(0, Math.min(target.card.x + target.card.w / 2 - width / 2, stage.width - width));
  const busy = commands.busy || !commands.canWrite; const shortlist = context.output === 'shortlist' || assignment.shortlist_included;
  const run = (command: Command) => { void commands.run(command); };
  return <div className="se-toolbar" role="toolbar" aria-label={`Actions for ${name}, ${slotLabel}`} style={{ top, left }}>
    <div className="se-toolbar-group" role="group" aria-label="Position">{(['main', 'option', 'backup'] as const).map(position =>
      <button key={position} type="button" className="se-tool" aria-pressed={assignment.position === position} disabled={busy}
        onClick={() => { if (assignment.position !== position) run(setPosition(context, roleId, assignment, position, name)); }}>{WORD[position]}</button>)}</div>
    <span className="se-toolbar-sep" aria-hidden="true" />
    <button type="button" className="se-tool se-tool-icon" aria-pressed={shortlist} aria-label={shortlist ? 'On the Shortlist · remove' : 'Star for the Shortlist'} title={shortlist ? 'On the Shortlist' : 'Star for the Shortlist'} disabled={busy}
      onClick={() => run(setShortlist(context, assignment, !assignment.shortlist_included, name))}><Icon name={shortlist ? 'star-filled' : 'star'} /></button>
    <button type="button" className="se-tool se-tool-icon" aria-label="Move to another slide" title="Move to another slide" disabled={busy} onClick={onMove}><Icon name="order" /></button>
    <button type="button" className="se-tool se-tool-icon" aria-label="Open profile" title="Open profile" onClick={onProfile}><Icon name="people" /></button>
    <button type="button" className="se-tool se-tool-icon se-tool-danger" aria-label={`Remove from ${slotLabel}`} title={`Remove from ${slotLabel}`} disabled={busy} onClick={() => onRemove(assignment)}><Icon name="trash" /></button>
  </div>;
}

function MovePicker({ deck, assignment, name, fromLabel, fromRole, context, onDone }: { deck: LayerContext; assignment: Assignment; name: string; fromLabel: string; fromRole: string; context: CastingContext; onDone: () => void }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const confirm = useConfirm(); const fit = useFit();
  const [keep, setKeep] = useState(false);
  const candidate = draft.source!.pool.find(item => item.id === assignment.workspace_candidate_id)?.candidate_id ?? '';
  const pages = deck.deck.pages.filter(page => { const slot = slotOf(page); return slot && slot !== assignment.slot_id; });
  const seen = new Set<string>(); const targets = pages.filter(page => { const slot = slotOf(page)!; if (seen.has(slot)) return false; seen.add(slot); return true; });
  return <div className="se-pop-body"><h3>Move {name}</h3><p className="small muted">From {fromLabel}. Choose the slide.</p>
    <div className="segmented" role="group" aria-label="Move or copy"><button type="button" aria-pressed={!keep} onClick={() => setKeep(false)}>Move here</button><button type="button" aria-pressed={keep} onClick={() => setKeep(true)}>Also add here</button></div>
    <ul className="se-list">{targets.map(page => { const slot = draft.source!.slots.find(row => row.id === slotOf(page))!; const number = deck.deck.pages.indexOf(page) + 1;
      const role = fit.roles.find(item => item.id === slot.role_id); const view = slot.role_id === fromRole ? { fits: null, reason: '' } : fitView(fit.fits, candidate, role);
      return <li key={page.key}><button type="button" className="se-list-item" disabled={commands.busy} onClick={() => { onDone();
          void confirmFit(confirm, view, name, role).then(override => { if (override !== null) void commands.run(movePerson(context, { roleId: fromRole, assignment, slotLabel: fromLabel }, { roleId: slot.role_id, slotId: slot.id, slotLabel: slot.label, keepHere: keep, override }, name)); }); }}>
        <span className="se-list-num">{number}</span><span>{page.label.split(' · ')[0]}{slot.label && !page.label.startsWith(slot.label) ? ` · ${slot.label}` : ''}</span>
        {view.fits === false && <span className="se-fit se-fit-no" title={view.reason}>Doesn’t fit</span>}<Icon name="arrow" /></button></li>; })}
      {!targets.length && <li className="small muted">There is no other slot yet. Add a role or a slot in Specs.</li>}</ul></div>;
}

/** The people picker of the "+" card: people already in the project, or anyone in the Cast Library (added to the project
 * as they are placed). Uploads and project details open the People sheet. */
function PeoplePicker({ context, roleId, slotId, slotLabel, onDone, onPeople }: { context: CastingContext; roleId: string; slotId: string; slotLabel: string; onDone: () => void; onPeople: () => void }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const confirm = useConfirm(); const fit = useFit(); const source = draft.source!;
  const [tab, setTab] = useState<'project' | 'library'>('project'); const [position, setPos] = useState<Position>('option'); const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const role = fit.roles.find(item => item.id === roleId) ?? null; const filtered = Boolean(role && hasRoleCastFilters(role.cast_filters));
  const onSlot = new Set(source.assignments.filter(row => row.slot_id === slotId).map(row => row.workspace_candidate_id));
  const profiles = usePoolProfiles(source.pool, source.candidates);
  const term = query.trim().toLowerCase();
  const matching = source.pool.filter(item => !onSlot.has(item.id)).map(item => ({ item, profile: profiles[item.candidate_id] ?? null, view: fitView(fit.fits, item.candidate_id, role) }))
    .filter(({ profile }) => !term || (profile?.facts.name ?? '').toLowerCase().includes(term) || (profile?.facts.casting_id ?? '').toLowerCase().includes(term))
    .sort((a, b) => (a.profile?.facts.name ?? '').localeCompare(b.profile?.facts.name ?? ''));
  // m38: only people who fit the role's requirements are listed unless the producer asks to see everyone.
  const { shown, hidden } = partitionByFit(matching, entry => entry.view);
  const pool = showAll ? [...shown, ...hidden] : shown;
  const checking = filtered && !fit.ready;
  async function add(poolId: string, label: string, view: FitView) {
    const override = await confirmFit(confirm, view, label, role); if (override === null) return;
    onDone(); void commands.run(addPerson(context, roleId, slotId, poolId, position, label, slotLabel, override));
  }
  return <div className="se-pop-body se-picker"><h3>Add to {slotLabel}</h3>
    <RequirementsLine role={role} onEdit={() => { onDone(); fit.openRequirements(roleId); }} />
    <div className="segmented" role="tablist" aria-label="Where to find people"><button type="button" role="tab" aria-selected={tab === 'project'} aria-pressed={tab === 'project'} onClick={() => setTab('project')}>In project <span className="segment-count">{filtered ? shown.length : source.pool.length}</span></button>
      <button type="button" role="tab" aria-selected={tab === 'library'} aria-pressed={tab === 'library'} onClick={() => setTab('library')}>Cast Library</button></div>
    <label className="se-search"><Icon name="search" /><span className="sr-only">Search people</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder={tab === 'project' ? 'Filter by name or casting ID' : 'Search the Cast Library'} autoFocus /></label>
    {tab === 'project' ? <>{checking && <p className="small muted" role="status">Checking who fits…</p>}
      <ul className="se-list se-people">{(checking ? [] : pool).slice(0, 40).map(({ item, profile, view }) => { const picture = poolPicture(item); return <li key={item.id}>
      <button type="button" className="se-list-item" data-nofit={view.fits === false || undefined} disabled={commands.busy} onClick={() => void add(item.id, profile?.facts.name ?? 'This person', view)}>
        <span className="se-avatar">{picture ? <img src={`/api/v1/media/${encode(picture)}/content`} alt="" loading="lazy" /> : <CandidatePortrait candidateId={item.candidate_id} name={profile?.facts.name ?? null} />}</span>
        <span className="se-person"><b>{profile?.facts.name ?? 'Loading…'}</b><span className="small muted">{view.fits === false ? view.reason : personDetails(profile?.facts) || ' '}</span></span>
        <FitBadge view={view} /><span className="se-add">Add</span></button></li>; })}
      {!checking && !pool.length && <li className="small muted">{hidden.length ? `Nobody in the project fits ${role?.name ?? 'this role'} yet. Search the Cast Library, or show everyone.` : source.pool.length ? 'Everyone in the project is already on this slide, or no name matches.' : 'Nobody is in the project yet. Search the Cast Library or upload.'}</li>}</ul>
      {filtered && hidden.length > 0 && <HiddenToggle hidden={hidden.length} showAll={showAll} onToggle={() => setShowAll(!showAll)} />}</>
      : <LibraryResults query={query} context={context} role={role} slotId={slotId} slotLabel={slotLabel} position={position} onDone={onDone} />}
    <div className="se-picker-foot"><span className="small muted">Add as</span>
      <div className="segmented" role="group" aria-label="Position">{(['main', 'option', 'backup'] as const).map(value => <button key={value} type="button" aria-pressed={position === value} onClick={() => setPos(value)}>{WORD[value]}</button>)}</div>
      <button type="button" className="button button-small button-quiet" onClick={() => { onDone(); onPeople(); }}><Icon name="upload" />Upload or manage</button></div>
  </div>;
}

/** The role's requirements above every cast list, with the way to change them. */
function RequirementsLine({ role, onEdit }: { role: Role | null; onEdit: () => void }) {
  const items = role?.cast_filters && hasRoleCastFilters(role.cast_filters) ? roleFilterSummary(role.cast_filters) : [];
  return <div className="se-req-line"><span className="se-band-label">Who fits</span>
    {items.length ? items.slice(0, 5).map(item => <span key={item.key} className="se-chip" title={item.label}>{item.text}</span>) : <span className="se-chip se-chip-empty">No requirements · everyone fits</span>}
    {items.length > 5 && <span className="se-chip">+{items.length - 5}</span>}
    <button type="button" className="se-chip se-chip-action" onClick={onEdit}><Icon name="edit" />{items.length ? 'Edit requirements' : 'Set requirements'}</button></div>;
}
function FitBadge({ view }: { view: FitView }) {
  if (view.fits === null) return null;
  return view.fits ? <span className="se-fit se-fit-all">Fits</span> : <span className="se-fit se-fit-no" title={view.reason}>Doesn’t fit</span>;
}
function HiddenToggle({ hidden, showAll, onToggle }: { hidden: number; showAll: boolean; onToggle: () => void }) {
  return <button type="button" className="button button-small button-quiet se-hidden-toggle" aria-pressed={showAll} onClick={onToggle}>
    <Icon name={showAll ? 'filter' : 'eye'} />{showAll ? 'Only people who fit' : `Show everyone (${hidden} hidden)`}</button>;
}

/** The facts that matter when casting: age, gender, height, city and languages. Never the internal casting ID. */
function personDetails(facts: CandidateFacts | null | undefined) {
  if (!facts) return '';
  const gender = facts.stated_gender?.trim(); const languages = facts.languages.filter(Boolean).slice(0, 2).join(', ');
  return [facts.age_or_range, gender ? gender[0]!.toUpperCase() + gender.slice(1) : null, facts.height_measurements, facts.city, languages].filter(Boolean).join(' · ');
}

function LibraryResults({ query, context, role, slotId, slotLabel, position, onDone }: { query: string; context: CastingContext; role: Role | null; slotId: string; slotLabel: string; position: Position; onDone: () => void }) {
  const commands = useCommands(); const confirm = useConfirm(); const [items, setItems] = useState<LibraryCandidate[]>([]); const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle'); const [error, setError] = useState('');
  const [showAll, setShowAll] = useState(false); const [hidden, setHidden] = useState<number | null>(null);
  const roleId = role?.id ?? ''; const filtersKey = JSON.stringify(role?.cast_filters ?? {}); const filtered = Boolean(role && hasRoleCastFilters(role.cast_filters));
  useEffect(() => {
    const term = query.trim(); const controller = new AbortController();
    const timer = setTimeout(() => {
      setState('loading');
      // m38: the server lists only people who fit the slot's role (show_all keeps everyone, labelled).
      const params = new URLSearchParams({ include_unknown: 'true', workspace_id: context.workspaceId, limit: '20', ...(roleId ? { role_id: roleId } : {}), ...(showAll ? { show_all: 'true' } : {}), ...(term ? { q: term } : {}) });
      api<LibraryCandidate[]>(`/api/v1/candidates?${params}`, { signal: controller.signal }).then(result => {
        setItems(result.data); setHidden((result as unknown as { role_filter?: { hidden_count: number | null } }).role_filter?.hidden_count ?? null); setState('idle'); })
        .catch(reason => { if (!controller.signal.aborted) { setError(errorMessage(reason)); setState('error'); } });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, context.workspaceId, roleId, filtersKey, showAll]);
  async function place(candidate: LibraryCandidate) {
    const name = candidate.facts.name ?? 'This person';
    const fit = candidate.role_fit ? parseRoleFit(candidate.role_fit) : null;
    const override = await confirmFit(confirm, { fits: filtered && fit ? fit.fits : null, reason: fit ? roleFitReason(fit) : '' }, name, role); if (override === null) return;
    onDone();
    void commands.run({ label: `Add ${name}`, done: `${name} added to the project and to ${slotLabel}.`, run: async send => {
      const poolId = candidate.membership?.workspace_candidate_id ?? (await send<WorkspaceCandidateAdded>(`library:${candidate.id}`, `/api/v1/workspaces/${encode(context.workspaceId)}/candidates`, 'POST',
        { candidate_id: candidate.id, slot_id: slotId, ...(override ? { override_requirements: true } : {}) })).id;
      return addPerson(context, roleId, slotId, poolId, position, name, slotLabel, override).run(send);
    } });
  }
  if (state === 'error') return <p className="small text-warn" role="alert">{error}</p>;
  return <><ul className="se-list se-people" aria-busy={state === 'loading'}>{items.map(candidate => { const fit = candidate.role_fit; const view: FitView = filtered && fit ? { fits: fit.fits, reason: fit.fits ? '' : roleFitReason(fit) } : { fits: null, reason: '' };
    return <li key={candidate.id}>
    <button type="button" className="se-list-item" data-nofit={view.fits === false || undefined} disabled={commands.busy} onClick={() => void place(candidate)}>
      <span className="se-avatar"><CandidatePortrait candidateId={candidate.id} name={candidate.facts.name} hint={{ photo: candidate.portrait_photo, frameAssetId: candidate.portrait_frame_asset_id }} /></span>
      <span className="se-person"><b>{candidate.facts.name ?? 'Unnamed person'}</b><span className="small muted">{view.fits === false ? view.reason : [personDetails(candidate.facts), candidate.membership ? 'In project' : ''].filter(Boolean).join(' · ') || ' '}</span></span>
      <FitBadge view={view} /><span className="se-add">Add</span></button></li>; })}
    {state === 'idle' && !items.length && <li className="small muted">{filtered && !showAll ? `No one in the Cast Library fits ${role?.name ?? 'this role'}${query.trim() ? ' with that name' : ''}.` : 'No one matches. Try another name or casting ID.'}</li>}</ul>
    {filtered && (showAll || (hidden ?? 0) > 0) && <HiddenToggle hidden={hidden ?? 0} showAll={showAll} onToggle={() => setShowAll(!showAll)} />}</>;
}

/** The people tray under the slide: everyone in the project who is on no slide yet, with how they fit this slide's role.
 * "Add here" places them on the current slot as Option; any card can also be dragged onto the slide or onto a slide in
 * the strip. Collapsing it gives the slide the whole height. */
function PeopleTray({ page, context, onPeople }: { page: StagePage | null; context: CastingContext; onPeople: () => void }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const confirm = useConfirm(); const fit = useFit(); const source = draft.source!;
  const [open, setOpen] = useState(true); const [everyone, setEveryone] = useState(false); const [showAll, setShowAll] = useState(false);
  const profiles = usePoolProfiles(source.pool, source.candidates);
  const slotId = page ? slotOf(page) : null; const slot = slotId ? source.slots.find(row => row.id === slotId) ?? null : null;
  const role = slot ? fit.roles.find(item => item.id === slot.role_id) ?? null : null; const filtered = Boolean(role && hasRoleCastFilters(role.cast_filters));
  const placed = new Set(source.assignments.map(row => row.workspace_candidate_id));
  const onThisSlot = new Set(slot ? source.assignments.filter(row => row.slot_id === slot.id).map(row => row.workspace_candidate_id) : []);
  const all = source.pool.filter(item => everyone ? !onThisSlot.has(item.id) : !placed.has(item.id))
    .map(item => ({ item, profile: profiles[item.candidate_id] ?? null, view: fitView(fit.fits, item.candidate_id, role) }));
  // m38: on a slot slide the tray lists only people who fit that role unless the producer shows everyone.
  const { shown, hidden } = partitionByFit(all, entry => entry.view);
  const people = showAll ? [...shown, ...hidden] : shown;
  async function addHere(poolId: string, name: string, view: FitView) {
    if (!slot) return; const override = await confirmFit(confirm, view, name, role); if (override === null) return;
    void commands.run(addPerson(context, slot.role_id, slot.id, poolId, 'option', name, slot.label, override));
  }
  const unplaced = source.pool.filter(item => !placed.has(item.id)).length;
  return <section className="se-tray" data-open={open || undefined} aria-label="People tray">
    <header className="se-tray-head">
      <button type="button" className="se-tray-toggle" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name={open ? 'chevron-down' : 'chevron-up'} /><b>People tray</b>
        <span className="se-rail-count">{unplaced}</span><span className="small muted">not on any slide</span></button>
      {open && <><div className="segmented se-tray-scope" role="group" aria-label="Who to show"><button type="button" aria-pressed={!everyone} onClick={() => setEveryone(false)}>Not on a slide</button><button type="button" aria-pressed={everyone} onClick={() => setEveryone(true)}>Everyone in project</button></div>
        <span className="se-bar-spacer" />{slot && filtered && <span className="small muted">{showAll ? 'Everyone' : 'People who fit'} <b>{role?.name}</b>{hidden.length > 0 && <> · <button type="button" className="link-button" onClick={() => setShowAll(!showAll)}>{showAll ? 'only people who fit' : `show ${hidden.length} who don’t`}</button></>}</span>}
        {slot && <button type="button" className="button button-small button-quiet" onClick={() => fit.openRequirements(slot.role_id)}><Icon name="edit" />Requirements</button>}
        <button type="button" className="button button-small" onClick={onPeople}><Icon name="upload" />Upload or add from Library</button></>}
    </header>
    {open && <ul className="se-tray-list">{people.map(({ item, profile, view }) => { const name = profile?.facts.name ?? 'Loading…'; const picture = poolPicture(item);
      return <li key={item.id} className="se-tray-card" data-nofit={view.fits === false || undefined} draggable={commands.canWrite} onDragStart={(event: DragEvent) => { event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ poolId: item.id, name })); event.dataTransfer.effectAllowed = 'copy'; }}>
        <span className="se-tray-picture">{picture ? <img src={`/api/v1/media/${encode(picture)}/content`} alt="" loading="lazy" /> : <Icon name="people" />}</span>
        <span className="se-tray-name" title={name}>{name}</span>
        <span className="se-tray-meta">{[profile?.facts.age_or_range, profile?.facts.city].filter(Boolean).join(' · ') || ' '}</span>
        <FitBadge view={view} />
        <button type="button" className="se-tray-add" disabled={!slot || commands.busy || !commands.canWrite} aria-label={slot ? `Add here: ${name} to ${slot.label}` : `Open a slot: ${name} is added to the slot slide you open`}
          onClick={() => void addHere(item.id, name, view)}><Icon name="plus" />{slot ? 'Add here' : 'Open a slot'}</button>
      </li>; })}
      {!people.length && <li className="se-tray-empty small muted">{hidden.length ? `Nobody here fits ${role?.name ?? 'this role'}. Add people who fit from the Cast Library, or show everyone.` : everyone ? 'Everyone in the project is on this slide.' : 'Everyone in the project is on a slide. Upload or add more from the Cast Library.'}</li>}</ul>}
  </section>;
}
