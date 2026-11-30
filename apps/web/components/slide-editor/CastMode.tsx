'use client';

import { useEffect, useMemo, useState, type CSSProperties, type DragEvent, type KeyboardEvent } from 'react';
import type { LibraryCandidate, WorkspaceCandidateAdded } from '@eps/domain';
import type { Assignment } from '../../../../packages/domain/src/casting-types';
import type { Candidate } from '../../../../packages/domain/src/candidate-types';
import { api, errorMessage, type Actor } from '../api';
import { CandidateDetailView } from '../CandidateDetailView';
import { Icon } from '../Icon';
import { Drawer } from '../ui/Overlay';
import { useConfirm } from '../ui/Confirm';
import { WorkspaceCandidatesView } from '../WorkspaceCandidatesView';
import type { StagePage } from '../workspace/stage-pages';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { addPerson, movePerson, removePerson, reorderSlot, setPosition, setShortlist, type CastingContext } from './casting-ops';
import { useCommands, type Command } from './commands';
import { plusCell, type PersonTarget, type Rect } from './hit-map';
import { Popover } from './Popover';
import { DRAG_TYPE, SlideEditor, type LayerContext } from './SlideEditor';

type Position = 'main' | 'option' | 'backup';
const WORD: Record<Position, string> = { main: 'Main', option: 'Option', backup: 'Backup' };
const encode = encodeURIComponent;
const box = (rect: Rect): CSSProperties => ({ left: rect.x, top: rect.y, width: rect.w, height: rect.h });
const slotOf = (page: StagePage) => page.kind === 'detail' || page.kind === 'pending' ? (page.slides ?? [page.slide]).find(slide => slide?.slot_id)?.slot_id ?? null : null;

/** Cast mode: casting happens on the pages. Every slot page shows its people as cards with their actions, plus an
 * edit-only "+" card; people not on any slide are in the People sheet. */
export function CastMode({ workspaceId, projectId, actor, storageOrigin, onWorkspaceChanged }: { workspaceId: string; projectId: string; actor: Actor; storageOrigin?: string; onWorkspaceChanged: () => void }) {
  const draft = useWorkspaceDraft(); const commands = useCommands();
  const [sheet, setSheet] = useState(false); const [profile, setProfile] = useState<string | null>(null);
  const context: CastingContext = { workspaceId, output: draft?.output ?? 'selection' };
  const source = draft?.source;
  const assignments = useMemo(() => new Map((source?.assignments ?? []).map(row => [row.id, row])), [source?.assignments]);
  const slots = useMemo(() => new Map((source?.slots ?? []).map(row => [row.id, row])), [source?.slots]);
  const drop = {
    accepts: (page: StagePage) => slotOf(page) !== null,
    onDrop: (page: StagePage, payload: string) => {
      const { assignmentId } = JSON.parse(payload) as { assignmentId: string }; const row = assignments.get(assignmentId); const target = slotOf(page);
      const from = row && slots.get(row.slot_id); const to = target && slots.get(target);
      if (!row || !from || !to || from.id === to.id) return;
      const name = nameOf(row); void commands.run(movePerson(context, { roleId: from.role_id, assignment: row, slotLabel: from.label }, { roleId: to.role_id, slotId: to.id, slotLabel: to.label }, name));
    },
  };
  function nameOf(row: Assignment) { const pool = source?.pool.find(item => item.id === row.workspace_candidate_id); return (pool && source?.candidates[pool.candidate_id]?.facts.name) || 'This person'; }
  return <>
    <SlideEditor modeLabel="Cast" drop={drop} hint="Click a person for actions · + adds people · drag a card onto a slide to move it"
      badge={page => page.kind === 'pending' ? 'Open' : undefined}
      railFooter={<button type="button" className="se-rail-action" onClick={() => setSheet(true)}><Icon name="people" />People &amp; uploads</button>}
      layer={layer => <CastLayer key={slotOf(layer.page) ?? layer.page.key} layer={layer} context={context} onProfile={setProfile} onPeople={() => setSheet(true)} />} />
    {sheet && <Drawer wide title="People in this project" description="Add from the Cast Library, upload new material, or edit project details. Drag is on the slides." onClose={() => { setSheet(false); draft?.refresh(true); }}>
      <WorkspaceCandidatesView workspaceId={workspaceId} projectId={projectId} actor={actor} storageOrigin={storageOrigin} onDirtyChange={() => undefined} onWorkspaceChanged={() => { onWorkspaceChanged(); draft?.refresh(); }} />
    </Drawer>}
    {profile && <Drawer wide title="Profile" description="Facts here are Cast Library facts, shared with every project." onClose={() => { setProfile(null); draft?.refresh(true); }}>
      <CandidateDetailView candidateId={profile} actor={actor} onDirtyChange={() => undefined} />
    </Drawer>}
  </>;
}

function CastLayer({ layer, context, onProfile, onPeople }: { layer: LayerContext; context: CastingContext; onProfile: (candidateId: string) => void; onPeople: () => void }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const confirm = useConfirm();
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
    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault(); const at = slotOrder.indexOf(id); const next = at + (event.key === 'ArrowLeft' ? -1 : 1);
      if (at < 0 || next < 0 || next >= slotOrder.length) return; const after = [...slotOrder]; after.splice(at, 1); after.splice(next, 0, id);
      void commands.run(reorderSlot(context, slot!.id, slotOrder, after));
    }
  }
  const editable = commands.canWrite;
  return <>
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
    {editable && (plus || fallback) && <button type="button" className={`se-hit ${plus ? 'se-plus' : 'se-plus-pill'}`} style={box((plus ?? fallback)!)} aria-label={`Add person to ${slot.label}`} aria-expanded={picking}
      onClick={() => { setPicking(!picking); setSelected(null); setMoving(null); }}><span aria-hidden="true">+</span><span className="se-plus-label">Add person</span></button>}
    {chosen && <CardToolbar target={chosen} stage={stage} assignment={row(chosen)} name={name(chosen)} slotLabel={slot.label} roleId={slot.role_id} context={context}
      onProfile={() => { const pool = source.pool.find(item => item.id === row(chosen)?.workspace_candidate_id); if (pool) onProfile(pool.candidate_id); }}
      onMove={() => setMoving(chosen.slide.assignment_id)}
      onRemove={async assignment => { if (await confirm({ title: `Remove ${name(chosen)} from ${slot.label}?`, description: 'They stay in the project and the Cast Library. You can undo this.', confirmLabel: 'Remove from slot', danger: true })) { setSelected(null); void commands.run(removePerson(context, slot.role_id, assignment, name(chosen), slot.label)); } }} />}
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
  const draft = useWorkspaceDraft()!; const commands = useCommands();
  const [keep, setKeep] = useState(false);
  const pages = deck.deck.pages.filter(page => { const slot = slotOf(page); return slot && slot !== assignment.slot_id; });
  const seen = new Set<string>(); const targets = pages.filter(page => { const slot = slotOf(page)!; if (seen.has(slot)) return false; seen.add(slot); return true; });
  return <div className="se-pop-body"><h3>Move {name}</h3><p className="small muted">From {fromLabel}. Choose the slide.</p>
    <div className="segmented" role="group" aria-label="Move or copy"><button type="button" aria-pressed={!keep} onClick={() => setKeep(false)}>Move here</button><button type="button" aria-pressed={keep} onClick={() => setKeep(true)}>Also add here</button></div>
    <ul className="se-list">{targets.map(page => { const slot = draft.source!.slots.find(row => row.id === slotOf(page))!; const number = deck.deck.pages.indexOf(page) + 1;
      return <li key={page.key}><button type="button" className="se-list-item" disabled={commands.busy} onClick={() => { onDone(); void commands.run(movePerson(context, { roleId: fromRole, assignment, slotLabel: fromLabel }, { roleId: slot.role_id, slotId: slot.id, slotLabel: slot.label, keepHere: keep }, name)); }}>
        <span className="se-list-num">{number}</span><span>{page.label.split(' · ')[0]}{slot.label && !page.label.startsWith(slot.label) ? ` · ${slot.label}` : ''}</span><Icon name="arrow" /></button></li>; })}
      {!targets.length && <li className="small muted">There is no other slot yet. Add a role or a slot in Specs.</li>}</ul></div>;
}

/** The people picker of the "+" card: people already in the project, or anyone in the Cast Library (added to the project
 * as they are placed). Uploads and project details open the People sheet. */
function PeoplePicker({ context, roleId, slotId, slotLabel, onDone, onPeople }: { context: CastingContext; roleId: string; slotId: string; slotLabel: string; onDone: () => void; onPeople: () => void }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const source = draft.source!;
  const [tab, setTab] = useState<'project' | 'library'>('project'); const [position, setPos] = useState<Position>('option'); const [query, setQuery] = useState('');
  const onSlot = new Set(source.assignments.filter(row => row.slot_id === slotId).map(row => row.workspace_candidate_id));
  const [profiles, setProfiles] = useState<Record<string, Candidate>>(() => ({ ...source.candidates }));
  const missing = useMemo(() => source.pool.filter(item => !profiles[item.candidate_id]).map(item => item.candidate_id), [source.pool, profiles]);
  useEffect(() => {
    if (!missing.length) return; let live = true;
    void (async () => { for (let n = 0; n < missing.length && live; n += 8) {
      const batch = missing.slice(n, n + 8); const found = await Promise.allSettled(batch.map(id => api<Candidate>(`/api/v1/candidates/${encode(id)}`)));
      if (!live) return; const add: Record<string, Candidate> = {}; found.forEach((result, at) => { if (result.status === 'fulfilled') add[batch[at]] = result.value.data; });
      setProfiles(current => ({ ...current, ...add }));
    } })();
    return () => { live = false; };
  }, [missing]);
  const pool = source.pool.filter(item => !onSlot.has(item.id)).map(item => ({ item, profile: profiles[item.candidate_id] ?? null }))
    .filter(({ profile }) => !query.trim() || (profile?.facts.name ?? '').toLowerCase().includes(query.trim().toLowerCase()) || (profile?.facts.casting_id ?? '').toLowerCase().includes(query.trim().toLowerCase()));
  function add(poolId: string, label: string) { onDone(); void commands.run(addPerson(context, roleId, slotId, poolId, position, label, slotLabel)); }
  return <div className="se-pop-body se-picker"><h3>Add to {slotLabel}</h3>
    <div className="segmented" role="tablist" aria-label="Where to find people"><button type="button" role="tab" aria-selected={tab === 'project'} aria-pressed={tab === 'project'} onClick={() => setTab('project')}>In project <span className="segment-count">{source.pool.length}</span></button>
      <button type="button" role="tab" aria-selected={tab === 'library'} aria-pressed={tab === 'library'} onClick={() => setTab('library')}>Cast Library</button></div>
    <label className="se-search"><Icon name="search" /><span className="sr-only">Search people</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder={tab === 'project' ? 'Filter by name or casting ID' : 'Search the Cast Library'} autoFocus /></label>
    {tab === 'project' ? <ul className="se-list se-people">{pool.slice(0, 40).map(({ item, profile }) => <li key={item.id}>
      <button type="button" className="se-list-item" disabled={commands.busy} onClick={() => add(item.id, profile?.facts.name ?? 'This person')}>
        <span className="se-person"><b>{profile?.facts.name ?? 'Loading…'}</b><span className="small muted">{[profile?.facts.age_or_range, profile?.facts.city, profile?.facts.casting_id].filter(Boolean).join(' · ') || ' '}</span></span><span className="se-add">Add</span></button></li>)}
      {!pool.length && <li className="small muted">{source.pool.length ? 'Everyone in the project is already on this slide, or no name matches.' : 'Nobody is in the project yet. Search the Cast Library or upload.'}</li>}</ul>
      : <LibraryResults query={query} context={context} roleId={roleId} slotId={slotId} slotLabel={slotLabel} position={position} onDone={onDone} />}
    <div className="se-picker-foot"><span className="small muted">Add as</span>
      <div className="segmented" role="group" aria-label="Position">{(['main', 'option', 'backup'] as const).map(value => <button key={value} type="button" aria-pressed={position === value} onClick={() => setPos(value)}>{WORD[value]}</button>)}</div>
      <button type="button" className="button button-small button-quiet" onClick={() => { onDone(); onPeople(); }}><Icon name="upload" />Upload or manage</button></div>
  </div>;
}

function LibraryResults({ query, context, roleId, slotId, slotLabel, position, onDone }: { query: string; context: CastingContext; roleId: string; slotId: string; slotLabel: string; position: Position; onDone: () => void }) {
  const commands = useCommands(); const [items, setItems] = useState<LibraryCandidate[]>([]); const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle'); const [error, setError] = useState('');
  useEffect(() => {
    const term = query.trim(); const controller = new AbortController();
    const timer = setTimeout(() => {
      setState('loading');
      const params = new URLSearchParams({ include_unknown: 'true', workspace_id: context.workspaceId, limit: '20', ...(term ? { q: term } : {}) });
      api<LibraryCandidate[]>(`/api/v1/candidates?${params}`, { signal: controller.signal }).then(result => { setItems(result.data); setState('idle'); })
        .catch(reason => { if (!controller.signal.aborted) { setError(errorMessage(reason)); setState('error'); } });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, context.workspaceId]);
  function place(candidate: LibraryCandidate) {
    const name = candidate.facts.name ?? 'This person'; onDone();
    void commands.run({ label: `Add ${name}`, done: `${name} added to the project and to ${slotLabel}.`, run: async send => {
      const poolId = candidate.membership?.workspace_candidate_id ?? (await send<WorkspaceCandidateAdded>(`library:${candidate.id}`, `/api/v1/workspaces/${encode(context.workspaceId)}/candidates`, 'POST', { candidate_id: candidate.id })).id;
      return addPerson(context, roleId, slotId, poolId, position, name, slotLabel).run(send);
    } });
  }
  if (state === 'error') return <p className="small text-warn" role="alert">{error}</p>;
  return <ul className="se-list se-people" aria-busy={state === 'loading'}>{items.map(candidate => <li key={candidate.id}>
    <button type="button" className="se-list-item" disabled={commands.busy} onClick={() => place(candidate)}>
      <span className="se-person"><b>{candidate.facts.name ?? 'Unnamed person'}</b><span className="small muted">{[candidate.facts.age_or_range, candidate.facts.city, candidate.facts.casting_id].filter(Boolean).join(' · ') || ' '}{candidate.membership ? ' · in project' : ''}</span></span><span className="se-add">Add</span></button></li>)}
    {state === 'idle' && !items.length && <li className="small muted">No one matches. Try another name or casting ID.</li>}</ul>;
}
