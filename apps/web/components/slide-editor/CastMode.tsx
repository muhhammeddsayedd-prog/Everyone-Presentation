'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { CandidateFacts, LibraryCandidate, WorkspaceCandidateAdded } from '@eps/domain';
// The name-search module directly: the @eps/domain index also exports server storage (node:fs), which a client bundle cannot load.
import { nameKeys, nameMatchTier, nameQuery } from '../../../../packages/domain/src/name-search';
import type { Envelope } from '../api';
import { cachedRead } from '../../lib/cast-search-cache';
import { CAST_SEARCH_DELAY_MS, CastSearchBadge, CastSearchTerm, castSearchCache, MatchedText, MatchReason, useCastSearchMatch } from '../cast-search/CastSearch';
import { inCastingOutput, type Assignment } from '../../../../packages/domain/src/casting-types';
import { api, errorMessage } from '../api';
import { CandidatePortrait } from '../CandidatePortrait';
import { Icon, type IconName } from '../Icon';
import { useConfirm } from '../ui/Confirm';
import type { StagePage } from '../workspace/stage-pages';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { laneDefaultPosition } from '../workspace/lanes';
import { addPerson, bringIntoLane, hasStar, movePerson, removePerson, reorderSlot, setFinal, setPosition, setShortlist, star, starLabel, starred, type CastingContext } from './casting-ops';
import { presenceByPerson, presenceLabel, slotPageNumbers, type Presence } from './presence';
import { useCommands, type Command } from './commands';
import { fitView, partitionByFit, poolPicture, rolesFitKey, usePoolProfiles, useRoleFits, type FitMap, type FitView } from './cast-people';
import { hasRoleCastFilters, parseRoleFit, roleFilterSummary, roleFitReason } from '../../../../packages/domain/src/role-cast-filters';
import type { Role } from '../../../../packages/domain/src/specs-types';
import { gridGeometryOf, nextCellPlan, type PersonTarget, type Rect } from './hit-map';
import { AvailabilityDot } from '../availability/Availability';
import { useProjectAvailability } from '../availability/availability-store';
import { availabilitySummary } from '../../../../packages/domain/src/project-availability';
import { AddPersonSlot } from './AddPersonSlot';
import { FrameMode, shownPicture } from './FrameMode';
import { Popover } from './Popover';
import { ReplacePicture } from './ReplacePicture';
import { useWorkspaceSheets } from './sheets/WorkspaceSheets';
import { DRAG_TYPE, type LayerContext, type RailDrop } from './SlideEditor';
import { SignedImg } from '../SignedImg';

type Position = 'main' | 'option' | 'backup';
export const CAST_SHORTCUTS = [{ keys: 'Enter', does: 'Open the selected person’s actions' }, { keys: 'Double-click', does: 'Frame & picture: move, zoom or replace the person’s picture' }, { keys: 'M  ·  B', does: 'In Final: make the selected person Main or Backup' },
  { keys: 'S', does: 'Star: one lane up (Selection → Shortlist → Final), again to take back' }, { keys: 'Alt ←  ·  Alt →', does: 'Move the person earlier / later on the slide' }, { keys: 'Delete', does: 'Take the person out of this presentation (asks first on the Shortlist)' }, { keys: 'Esc', does: 'Close the actions' }];
const WORD: Record<Position, string> = { main: 'Main', option: 'Option', backup: 'Backup' };
const encode = encodeURIComponent;
const box = (rect: Rect): CSSProperties => ({ left: rect.x, top: rect.y, width: rect.w, height: rect.h });
export const slotOf = (page: StagePage) => page.kind === 'detail' || page.kind === 'pending' ? (page.slides ?? [page.slide]).find(slide => slide?.slot_id)?.slot_id ?? null : null;
/** The positions a lane offers (m69d): Main and Backup exist only in Final; the other lanes show no positions. */
const lanePositions = (lane: CastingContext['output']): ('main' | 'backup')[] => lane === 'final' ? ['main', 'backup'] : [];

/** An extra action on a person's card toolbar (a picture, facts review, guest comments…), shown in a popover at the card. */
export interface CardTool { key: string; icon: IconName; label: string; render: (close: () => void) => ReactNode }

/** m38: how project people fit each role, read from the server, plus the role requirements sheet. */
export interface FitState { fits: FitMap; ready: boolean; roles: readonly Role[]; openRequirements: (roleId: string) => void }
export const FitContext = createContext<FitState | null>(null);
function useFit() { return useContext(FitContext)!; }
export function useCastFit(workspaceId: string, openRequirements: (roleId: string) => void): FitState {
  const draft = useWorkspaceDraft(); const source = draft?.source;
  const roles = useMemo(() => source?.roles ?? [], [source?.roles]);
  const poolCandidates = useMemo(() => (source?.pool ?? []).map(item => item.candidate_id), [source?.pool]);
  const { fits, ready } = useRoleFits(workspaceId, poolCandidates, rolesFitKey(roles));
  return { fits, ready, roles, openRequirements };
}
type Confirm = ReturnType<typeof useConfirm>;
/** Asks before placing someone who does not fit; resolves to the override flag, or null when the producer cancels. */
async function confirmFit(confirm: Confirm, view: FitView, name: string, role: Pick<Role, 'name'> | null | undefined): Promise<boolean | null> {
  if (view.fits !== false) return false;
  const ok = await confirm({ title: `${name} doesn’t fit ${role?.name || 'this role'}`, description: <>{view.reason}. <br />Place them anyway? The slide keeps a “Doesn’t fit” mark in the editor.</>,
    confirmLabel: 'Place anyway', cancelLabel: 'Cancel' });
  return ok ? true : null;
}

/** Dropping onto a slide in the strip: a project person from the tray is added there; a card from a slide moves there. */
export function useCastDrop(context: CastingContext, fit: FitState): RailDrop {
  const draft = useWorkspaceDraft(); const commands = useCommands(); const confirm = useConfirm();
  const source = draft?.source; const { fits, roles } = fit;
  const candidateOf = (poolId: string) => source?.pool.find(item => item.id === poolId)?.candidate_id ?? '';
  const assignments = new Map((source?.assignments ?? []).map(row => [row.id, row]));
  const slots = new Map((source?.slots ?? []).map(row => [row.id, row]));
  return {
    accepts: (page: StagePage) => slotOf(page) !== null,
    onDrop: (page: StagePage, payload: string) => {
      const data = JSON.parse(payload) as { assignmentId?: string; poolId?: string; name?: string }; const target = slotOf(page);
      if (data.poolId) { const to = target && slots.get(target); if (!to) return; const poolId = data.poolId; const name = data.name ?? 'This person'; const role = roles.find(item => item.id === to.role_id);
        void confirmFit(confirm, fitView(fits, candidateOf(poolId), role), name, role).then(override => { if (override !== null) void commands.run(addPerson(context, to.role_id, to.id, poolId, laneDefaultPosition(), name, to.label, override)); }); return; }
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
}

/** The people on a slot slide as cards with their actions, plus an edit-only "+" card. Which actions a card offers
 * follows the lane: the star moves people one lane up (Selection → Shortlist → Final); Shortlist and Final take people out of themselves. */
/** `library` = false for people outside the company: they choose only from people already in the project (the Cast
 * Library is team-only), so the "+" picker has no Cast Library tab and the copy does not send them there. */
export function CastLayer({ layer, context, library = true, onProfile, onPeople, tools }: { layer: LayerContext; context: CastingContext; library?: boolean; onProfile: (candidateId: string) => void; onPeople: () => void; tools?: (target: PersonTarget, assignment: Assignment) => CardTool[] }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const confirm = useConfirm(); const fit = useFit();
  const source = draft.source!; const { page, targets, stage } = layer;
  const [selected, setSelected] = useState<string | null>(null); const [picking, setPicking] = useState(false); const [moving, setMoving] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null); const [tool, setTool] = useState<string | null>(null);
  // Framing the picture inside its frame on the slide, and the Replace picture sheet (owner 2026-12-03).
  const [framing, setFraming] = useState<string | null>(null); const [replacing, setReplacing] = useState<{ id: string; thenFrame: boolean } | null>(null);
  // In the workspace, Replace picture is one of the stacked panels (it can be minimized and outlives this slide).
  const sheets = useWorkspaceSheets();
  // Package K: each card shows its person's project availability as a dot (editor only, never printed).
  const availability = useProjectAvailability(context.workspaceId);
  // While someone is being added the previewed layout is held until the page redraws with them (or the add settles).
  const [awaiting, setAwaiting] = useState<number | null>(null);
  const slotId = slotOf(page); const slot = slotId ? source.slots.find(row => row.id === slotId) ?? null : null;
  const onPage = targets && slot ? targets.people.filter(target => target.slide.slot_id === slot.id).length : 0;
  const holding = awaiting !== null && onPage === awaiting;
  useEffect(() => { if (awaiting === null || commands.busy) return; const timer = setTimeout(() => setAwaiting(null), 1500); return () => clearTimeout(timer); }, [awaiting, commands.busy]);
  if (!slot || !targets) return null;
  const row = (target: PersonTarget) => target.slide.assignment_id ? source.assignments.find(item => item.id === target.slide.assignment_id) ?? null : null;
  const name = (target: PersonTarget) => target.slide.fields.name_or_id && !/^not provided$/iu.test(target.slide.fields.name_or_id) ? target.slide.fields.name_or_id : 'Unnamed person';
  const people = targets.people.filter(target => target.slide.slot_id === slot.id);
  const chosen = people.find(target => target.slide.assignment_id === selected) ?? null;
  // "+" only on the slot's last page: earlier pages are full (eighteen people, twelve from 1.4.6) and continue there.
  const lastPage = layer.deck.pages.filter(item => slotOf(item) === slot.id).at(-1)?.key === page.key;
  const plan = !targets.pending && lastPage ? nextCellPlan(people, stage, gridGeometryOf(layer.deck.template, layer.deck.review.output_type)) : null;
  const anchor: Rect | null = targets.pending ?? (plan ? plan.ghost ?? { x: plan.circle.x - 16, y: plan.circle.y - 16, w: 32, h: 32 } : null);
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
      const key = event.key.toLowerCase(); const wanted = context.output !== 'final' ? null : key === 'm' ? 'main' : key === 'b' ? 'backup' : null;
      if (wanted) { event.preventDefault(); setSelected(id); if (assignment.position !== wanted) void commands.run(setPosition(context, slot!.role_id, assignment, wanted, name(target))); return; }
      if (key === 's') { const step = star(context, assignment, name(target)); if (step) { event.preventDefault(); void commands.run(step); } return; }
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); void takeOut(assignment, target); return; }
    }
    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault(); const at = slotOrder.indexOf(id); const next = at + (event.key === 'ArrowLeft' ? -1 : 1);
      if (at < 0 || next < 0 || next >= slotOrder.length) return; const after = [...slotOrder]; after.splice(at, 1); after.splice(next, 0, id);
      void commands.run(reorderSlot(context, slot!.id, slotOrder, after));
    }
  }
  const editable = commands.canWrite;
  // Taking someone out follows the lane: Final takes them out of Final (they stay on the Shortlist), the Shortlist
  // takes them off it (they stay in the Selection; from Final too, asks first), and the Selection removes them from the
  // slot (asks first). Every step can be undone.
  async function takeOut(assignment: Assignment, target: PersonTarget) {
    if (context.output === 'final') { setSelected(null); void commands.run(setFinal(context, assignment, false, name(target))); return; }
    if (context.output === 'selection') {
      if (assignment.final_included && !await confirm({ title: `Remove ${name(target)} from the Shortlist?`, description: 'They are in Final too, so they leave Final as well. They stay in the Selection. You can undo this.', confirmLabel: 'Remove from Shortlist and Final' })) return;
      setSelected(null); void commands.run(setShortlist(context, assignment, false, name(target))); return;
    }
    if (await confirm({ title: `Remove ${name(target)} from ${slot!.label}?`, description: 'They leave the Selection, the Shortlist and Final for this slot. They stay in the project and the Cast Library. You can undo this.', confirmLabel: 'Remove from slot', danger: true })) { setSelected(null); void commands.run(removePerson(context, slot!.role_id, assignment, name(target), slot!.label)); }
  }
  // Project people dragged from the tray land on this slot as Option.
  const acceptPerson = (event: DragEvent) => { if (event.dataTransfer.types.includes(DRAG_TYPE)) event.preventDefault(); };
  const role = fit.roles.find(item => item.id === slot.role_id);
  const candidateOf = (poolId: string | undefined) => source.pool.find(item => item.id === poolId)?.candidate_id ?? '';
  const dropPerson = (event: DragEvent) => { const payload = event.dataTransfer.getData(DRAG_TYPE); if (!payload) return; const data = JSON.parse(payload) as { poolId?: string; name?: string };
    if (data.poolId) { event.preventDefault(); const poolId = data.poolId; const label = data.name ?? 'This person';
      void confirmFit(confirm, fitView(fit.fits, candidateOf(poolId), role), label, role).then(override => { if (override !== null) void commands.run(addPerson(context, slot!.role_id, slot!.id, poolId, laneDefaultPosition(), label, slot!.label, override)); }); } };
  const chosenRow = chosen ? row(chosen) : null; const chosenTools = chosen && chosenRow ? tools?.(chosen, chosenRow) ?? [] : [];
  const openTool = chosenTools.find(item => item.key === tool) ?? null;
  const poolOf = (assignmentId: string | null) => { const item = assignmentId ? source.assignments.find(entry => entry.id === assignmentId) : null; return item ? source.pool.find(entry => entry.id === item.workspace_candidate_id) ?? null : null; };
  const framedPool = framing && chosen?.slide.assignment_id === framing ? poolOf(framing) : null;
  // Every person whose slide shows a picture is framed in place: the pinned picture, else the first chosen frame.
  const framedPicture = framedPool && chosen ? shownPicture(framedPool, chosen.slide.frames, chosen.placeholder) : null;
  const framable = framedPool && framedPicture ? framedPool : null;
  const replacePool = replacing ? poolOf(replacing.id) : null;
  const replaceTarget = replacing ? people.find(target => target.slide.assignment_id === replacing.id) ?? null : null;
  function requestReplace(id: string, thenFrame: boolean) {
    const pool = poolOf(id); const target = people.find(item => item.slide.assignment_id === id);
    if (sheets && pool) { sheets.open({ kind: 'replace', id: pool.id, label: target ? name(target) : undefined }, { onPinned: () => { if (thenFrame) { setSelected(id); setFraming(id); } } }); return; }
    setReplacing({ id, thenFrame });
  }
  // Frame & picture: the picture the slide shows is framed in place (Replace sits in the frame bar); only a person with
  // no picture on the slide goes straight to choosing one.
  function startFraming(target: PersonTarget) {
    const id = target.slide.assignment_id; const pool = poolOf(id); if (!id || !pool) return; setTool(null); setMoving(null);
    if (target.photo && shownPicture(pool, target.slide.frames, target.placeholder)) setFraming(id); else requestReplace(id, Boolean(target.photo));
  }
  return <>
    {editable && <div className="se-drop-zone" aria-hidden="true" onDragOver={acceptPerson} onDrop={dropPerson} />}
    {people.map(target => {
      const id = target.slide.assignment_id; const assignment = row(target); const avail = assignment ? availability.items.get(assignment.workspace_candidate_id) : null;
      const label = `${name(target)}${context.output === 'final' && target.slide.position ? `, ${WORD[target.slide.position]}` : ''}${avail ? `, ${availabilitySummary(avail)}` : ''}`;
      return <button key={target.source} type="button" className="se-hit se-card" style={box(target.card)} aria-label={`${label}. Open actions`} aria-pressed={selected === id}
        data-drop={dragOver === id || undefined} draggable={editable && Boolean(assignment)}
        onClick={() => { setSelected(selected === id ? null : id); setPicking(false); setMoving(null); setTool(null); setFraming(null); }} onKeyDown={event => keys(event, target)}
        // Double-click goes straight to Frame & picture (owner 2026-12-10), the same as the toolbar's crop button.
        onDoubleClick={() => { if (!id || !assignment || !editable || commands.busy) return; setSelected(id); setPicking(false); startFraming(target); }}
        onDragStart={(event: DragEvent) => { if (!assignment) return; event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ assignmentId: assignment.id, slotId: slot.id })); event.dataTransfer.effectAllowed = 'move'; setSelected(null); }}
        onDragOver={(event: DragEvent) => { if (!event.dataTransfer.types.includes(DRAG_TYPE) || !id) return; event.preventDefault(); setDragOver(id); }}
        onDragLeave={() => setDragOver(null)}
        onDrop={(event: DragEvent) => { setDragOver(null); const payload = event.dataTransfer.getData(DRAG_TYPE); if (!payload || !id) return; event.preventDefault();
          const data = JSON.parse(payload) as { assignmentId: string; slotId: string }; if (data.slotId === slot.id && data.assignmentId !== id) reorder(data.assignmentId, id); }}>
        <AvailabilityDot item={avail} className="se-card-avail" /></button>;
    })}
    {editable && anchor && <AddPersonSlot plan={plan} pending={targets.pending} people={people} root={layer.root} stage={stage} slotLabel={slot.label} picking={picking} hold={holding}
      onPick={() => { setPicking(!picking); setSelected(null); setMoving(null); }} />}
    {chosen && !framable && <CardToolbar target={chosen} stage={stage} assignment={chosenRow} name={name(chosen)} slotLabel={slot.label} roleId={slot.role_id} context={context} tools={chosenTools} openTool={tool}
      onTool={key => { setTool(tool === key ? null : key); setMoving(null); }} onFrame={() => startFraming(chosen)}
      onProfile={() => { const pool = source.pool.find(item => item.id === chosenRow?.workspace_candidate_id); if (pool) onProfile(pool.candidate_id); }}
      onMove={() => { setMoving(chosen.slide.assignment_id); setTool(null); }}
      onRemove={assignment => { void takeOut(assignment, chosen); }} />}
    {chosen && openTool && <Popover key={openTool.key} anchor={chosen.photo ?? chosen.card} bounds={stage} label={`${openTool.label} · ${name(chosen)}`} onClose={() => setTool(null)} width={420}>
      {openTool.render(() => setTool(null))}
    </Popover>}
    {picking && anchor && <Popover anchor={anchor} bounds={stage} label={`Add person to ${slot.label}`} onClose={() => setPicking(false)} width={420} className="se-popover-fill">
      <PeoplePicker context={context} library={library} roleId={slot.role_id} slotId={slot.id} slotLabel={slot.label} pages={layer.deck.pages} onDone={adding => { if (adding) setAwaiting(people.length); setPicking(false); }} onPeople={onPeople} />
    </Popover>}
    {chosen && framable && framedPicture && chosen.photo && <FrameMode key={`${framable.id}:${framedPicture.asset_id}`} photo={chosen.photo} stage={stage} pool={framable} picture={framedPicture} name={name(chosen)}
      onDone={() => setFraming(null)} onReplace={() => requestReplace(framing!, true)} />}
    {replacing && replacePool && <ReplacePicture pool={replacePool} name={replaceTarget ? name(replaceTarget) : 'this person'} onClose={() => setReplacing(null)}
      onPinned={() => { const next = replacing; setReplacing(null); if (next.thenFrame) { setSelected(next.id); setFraming(next.id); } }} />}
    {moving && chosen && <Popover anchor={chosen.card} bounds={stage} label={`Move ${name(chosen)}`} onClose={() => setMoving(null)} width={360}>
      <MovePicker deck={layer} assignment={row(chosen)!} name={name(chosen)} fromLabel={slot.label} fromRole={slot.role_id} context={context} onDone={() => { setMoving(null); setSelected(null); }} />
    </Popover>}
  </>;
}

function CardToolbar({ target, stage, assignment, name, slotLabel, roleId, context, tools, openTool, onTool, onFrame, onProfile, onMove, onRemove }: {
  target: PersonTarget; stage: { width: number; height: number }; assignment: Assignment | null; name: string; slotLabel: string; roleId: string; context: CastingContext;
  tools: CardTool[]; openTool: string | null; onTool: (key: string) => void; onFrame: () => void; onProfile: () => void; onMove: () => void; onRemove: (assignment: Assignment) => void;
}) {
  const commands = useCommands(); const lane = context.output;
  if (!assignment) return null;
  const positions = lanePositions(lane); const width = 52 * positions.length + 42 * (5 + tools.length + (hasStar(lane) ? 1 : 0));
  const top = target.card.y - 52 >= -40 ? target.card.y - 52 : target.card.y + target.card.h + 8;
  const left = Math.max(0, Math.min(target.card.x + target.card.w / 2 - width / 2, stage.width - width));
  const busy = commands.busy || !commands.canWrite; const on = starred(lane, assignment); const starTip = starLabel(lane, assignment);
  const run = (command: Command) => { void commands.run(command); };
  const remove = lane === 'final' ? 'Remove from Final (stays on the Shortlist)' : lane === 'selection' ? `Remove from the Shortlist (stays in the Selection${assignment.final_included ? '; leaves Final too' : ''})` : `Remove from ${slotLabel}`;
  return <div className="se-toolbar" role="toolbar" aria-label={`Actions for ${name}, ${slotLabel}`} style={{ top, left }}>
    {positions.length > 0 && <><div className="se-toolbar-group" role="group" aria-label="Main or Backup">{positions.map(position =>
      <button key={position} type="button" className="se-tool" aria-pressed={assignment.position === position} disabled={busy}
        onClick={() => { if (assignment.position !== position) run(setPosition(context, roleId, assignment, position, name)); }}>{WORD[position]}</button>)}</div>
    <span className="se-toolbar-sep" aria-hidden="true" /></>}
    {hasStar(lane) && <button type="button" className="se-tool se-tool-icon" aria-pressed={on} aria-label={starTip} title={starTip} disabled={busy}
      onClick={() => { const step = star(context, assignment, name); if (step) run(step); }}><Icon name={on ? 'star-filled' : 'star'} /></button>}
    <button type="button" className="se-tool se-tool-icon" aria-label="Frame & picture" title="Frame & picture: move, zoom or replace the picture" disabled={busy} onClick={onFrame}><Icon name="crop" /></button>
    {tools.map(item => <button key={item.key} type="button" className="se-tool se-tool-icon" aria-pressed={openTool === item.key} aria-label={item.label} title={item.label} onClick={() => onTool(item.key)}>
      <Icon name={item.icon} /></button>)}
    <button type="button" className="se-tool se-tool-icon" aria-label="Move to another slide" title="Move to another slide" disabled={busy} onClick={onMove}><Icon name="order" /></button>
    <button type="button" className="se-tool se-tool-icon" aria-label="Open profile" title="Open profile" onClick={onProfile}><Icon name="people" /></button>
    <button type="button" className="se-tool se-tool-icon se-tool-danger" aria-label={remove} title={remove} disabled={busy} onClick={() => onRemove(assignment)}><Icon name={lane === 'shortlist' ? 'trash' : 'minus'} /></button>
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
function PeoplePicker({ context, library, roleId, slotId, slotLabel, pages, onDone, onPeople }: { context: CastingContext; library: boolean; roleId: string; slotId: string; slotLabel: string; pages: readonly StagePage[]; onDone: (adding?: boolean) => void; onPeople: () => void }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const confirm = useConfirm(); const fit = useFit(); const source = draft.source!;
  const lane = context.output;
  // In Final, Option means "let the slot decide": Main when it has none, else Backup.
  const [tab, setTab] = useState<'project' | 'library'>('project'); const [position, setPos] = useState<Position>(laneDefaultPosition()); const [query, setQuery] = useState('');
  // Item 11: who is already in this presentation, and on which slides; someone on this slide cannot be added again.
  const presence = useMemo(() => presenceByPerson(source.assignments, slotPageNumbers(pages, slotOf as (page: never) => string | null)), [source.assignments, pages]);
  const [showAll, setShowAll] = useState(false); const [searchOpen, setSearchOpen] = useState(false);
  const role = fit.roles.find(item => item.id === roleId) ?? null; const filtered = Boolean(role && hasRoleCastFilters(role.cast_filters));
  const onSlot = new Set(source.assignments.filter(row => row.slot_id === slotId && !row.archived).map(row => row.workspace_candidate_id));
  const profiles = usePoolProfiles(source.pool, source.candidates);
  // Shortlist and Final: people already on this slot in a wider lane are brought in (starred up), not added twice.
  const waiting = lane === 'shortlist' ? [] : source.assignments.filter(row => row.slot_id === slotId && !row.archived && !inCastingOutput(lane, row));
  const poolName = (poolId: string) => { const pool = source.pool.find(item => item.id === poolId); return (pool && profiles[pool.candidate_id]?.facts.name) || 'This person'; };
  // Package F: the same smart match as the Cast Library (Arabic or English, partial, by sound, one typo), best first.
  // Package D: people already on this slide stay listed, disabled, as "Added".
  // c17 (A3): the Arabic name counts too when the profile carries it (library rows do; single reads not yet).
  const typed = useMemo(() => nameQuery(query), [query]);
  const matching = source.pool.map(item => {
    const profile = profiles[item.candidate_id] ?? null;
    const tier = typed.text ? nameMatchTier(typed, nameKeys(profile?.facts.name ?? null, (profile as { name_ar?: string | null } | null)?.name_ar ?? null, profile?.facts.casting_id ?? null)) : 0;
    return { item, profile, view: fitView(fit.fits, item.candidate_id, role), tier };
  }).filter(entry => entry.tier !== null)
    .sort((a, b) => (a.tier ?? 0) - (b.tier ?? 0) || (a.profile?.facts.name ?? '').localeCompare(b.profile?.facts.name ?? ''));
  // m38: only people who fit the role's requirements are listed unless the producer asks to see everyone.
  const { shown, hidden } = partitionByFit(matching, entry => entry.view);
  const pool = showAll ? [...shown, ...hidden] : shown;
  const checking = filtered && !fit.ready;
  async function add(poolId: string, label: string, view: FitView) {
    const override = await confirmFit(confirm, view, label, role); if (override === null) return;
    onDone(true); void commands.run(addPerson(context, roleId, slotId, poolId, position, label, slotLabel, override));
  }
  const requirements = role?.cast_filters && hasRoleCastFilters(role.cast_filters) ? roleFilterSummary(role.cast_filters) : [];
  const requirementsLabel = requirements.length ? 'Edit requirements' : 'Set requirements';
  const requirementsTip = requirements.length ? `Who fits: ${requirements.map(item => item.text).join(' · ')}` : 'No requirements · everyone fits';
  const searching = query.trim().length > 0;
  function closeSearch(clear: boolean) { setSearchOpen(false); if (clear) setQuery(''); }
  return <div className="se-pop-body se-picker"><h3>Add to {slotLabel}</h3>
    <div className="se-picker-top">
      <div className="segmented" role="tablist" aria-label="Where to find people"><button type="button" role="tab" aria-selected={tab === 'project'} aria-pressed={tab === 'project'} onClick={() => setTab('project')}>In project <span className="segment-count">{filtered ? shown.length : source.pool.length}</span></button>
        {library && <button type="button" role="tab" aria-selected={tab === 'library'} aria-pressed={tab === 'library'} onClick={() => setTab('library')}>Cast Library</button>}</div>
      <button type="button" className="icon-button se-picker-icon" aria-expanded={searchOpen} data-active={(!searchOpen && searching) || undefined}
        aria-label={searchOpen ? 'Close search' : searching ? `Search: “${query.trim()}” (open to change)` : 'Search'} title={searchOpen ? 'Close search' : searching ? `Search: “${query.trim()}”` : 'Search'}
        onClick={() => searchOpen ? closeSearch(true) : setSearchOpen(true)}><Icon name={searchOpen ? 'close' : 'search'} />{!searchOpen && searching && <span className="se-picker-dot" aria-hidden="true" />}</button>
      <button type="button" className="icon-button se-picker-icon" aria-label="Upload or manage" title="Upload or manage people" onClick={() => { onDone(); onPeople(); }}><Icon name="upload" /></button>
      <button type="button" className="icon-button se-picker-icon" aria-label={requirementsLabel} title={requirementsTip} data-set={requirements.length > 0 || undefined} onClick={() => { onDone(); fit.openRequirements(roleId); }}>
        <Icon name="settings" />{requirements.length > 0 && <span className="se-picker-badge" aria-hidden="true">{requirements.length}</span>}</button>
    </div>
    {searchOpen && <label className="se-search se-picker-search"><Icon name="search" /><span className="sr-only">Search people</span>
      <input value={query} onChange={event => setQuery(event.target.value)} placeholder={tab === 'project' ? 'Filter by name or casting ID' : 'Search the Cast Library'} autoFocus
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); closeSearch(false); } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSearch(false); } }} /></label>}
    <div className="se-picker-as"><span className="small muted">{lane === 'final' ? 'Add to Final as' : 'Adds to'}</span>
      {lane === 'final' ? <div className="segmented" role="group" aria-label="Main or Backup"><button type="button" aria-pressed={position === 'option'} title="Main when this slide has no Main yet, otherwise Backup" onClick={() => setPos('option')}>Auto</button>{lanePositions(lane).map(value => <button key={value} type="button" aria-pressed={position === value} onClick={() => setPos(value)}>{WORD[value]}</button>)}</div>
        : <span className="small">{lane === 'selection' ? 'the Shortlist' : 'the Selection'}</span>}</div>
    <div className="se-picker-scroll">
    {waiting.length > 0 && <section className="se-picker-waiting" aria-label="Already on this slide in another lane">
      <p className="se-band-label">{lane === 'final' ? 'On this slide, not yet in Final' : 'On this slide, not yet on the Shortlist'}</p>
      <ul className="se-list se-people">{waiting.map(row => { const pool = source.pool.find(item => item.id === row.workspace_candidate_id); const picture = pool ? poolPicture(pool) : null; const label = poolName(row.workspace_candidate_id);
        return <li key={row.id}><button type="button" className="se-list-item" disabled={commands.busy || !commands.canWrite} onClick={() => { onDone(true); void commands.run(bringIntoLane(context, roleId, row, lane === 'final' && position !== 'option' ? position : null, label, lane === 'final' ? 'final' : 'selection')); }}>
          <span className="se-avatar">{picture ? <SignedImg src={`/api/v1/media/${encode(picture)}/content`} alt="" loading="lazy" /> : pool ? <CandidatePortrait candidateId={pool.candidate_id} name={label} /> : null}</span>
          <span className="se-person"><b>{label}</b><span className="small muted">{row.shortlist_included ? 'On the Shortlist' : 'In the Selection'}</span></span>
          <span className="se-add">{lane === 'final' ? 'Push to Final' : 'Add to Shortlist'}</span></button></li>; })}</ul>
    </section>}
    <CastSearchTerm term={query.trim()}>{tab === 'project' ? <>{checking && <p className="small muted" role="status">Checking who fits…</p>}
      <ul className="se-list se-people">{(checking ? [] : pool).map(({ item, profile, view }) => { const picture = poolPicture(item); const here = onSlot.has(item.id); const where = presenceLabel(presence.get(item.id), slotId); return <li key={item.id}>
      <button type="button" className="se-list-item" data-nofit={view.fits === false || undefined} data-here={here || undefined} disabled={commands.busy || here} aria-disabled={here || undefined}
        title={here ? `${profile?.facts.name ?? 'This person'} is already on this slide. A person is on a slide once; add them to another slide instead.` : undefined}
        onClick={() => { if (!here) void add(item.id, profile?.facts.name ?? 'This person', view); }}>
        <span className="se-avatar">{picture ? <SignedImg src={`/api/v1/media/${encode(picture)}/content`} alt="" loading="lazy" /> : <CandidatePortrait candidateId={item.candidate_id} name={profile?.facts.name ?? null} />}</span>
        <PickerName candidateId={item.candidate_id} name={profile?.facts.name ?? null} castingId={profile?.facts.casting_id ?? null} detail={view.fits === false ? view.reason : personDetails(profile?.facts) || ' '}
          extra={where ? <span className="se-presence" data-here={here || undefined}>{where}</span> : null} />
        <FitBadge view={view} /><span className="se-add">{here ? 'Added' : 'Add'}</span></button></li>; })}
      {!checking && !pool.length && <li className="small muted se-picker-empty">{hidden.length ? `Nobody in the project fits ${role?.name ?? 'this role'} yet. ${library ? 'Search the Cast Library, or show everyone.' : 'Show everyone, or upload more people.'}` : source.pool.length ? 'Everyone in the project is already on this slide, or no name matches.' : library ? 'Nobody is in the project yet. Search the Cast Library or upload.' : 'Nobody is in the project yet. Upload people or add them manually.'}</li>}</ul>
      {filtered && hidden.length > 0 && <HiddenToggle hidden={hidden.length} showAll={showAll} onToggle={() => setShowAll(!showAll)} />}</>
      : library && <LibraryResults query={query} context={context} role={role} slotId={slotId} slotLabel={slotLabel} position={position} presence={presence} onDone={onDone} />}</CastSearchTerm>
    </div>
  </div>;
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

const LIBRARY_PAGE = 40;
function LibraryResults({ query, context, role, slotId, slotLabel, position, presence, onDone }: { query: string; context: CastingContext; role: Role | null; slotId: string; slotLabel: string; position: Position; presence: ReadonlyMap<string, Presence>; onDone: (adding?: boolean) => void }) {
  const commands = useCommands(); const confirm = useConfirm(); const [items, setItems] = useState<LibraryCandidate[]>([]); const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle'); const [error, setError] = useState('');
  const [showAll, setShowAll] = useState(false); const [hidden, setHidden] = useState<number | null>(null);
  // The whole Cast Library is reachable: pages of 40 follow the server cursor as the list scrolls (or "Show more").
  const [cursor, setCursor] = useState<string | null>(null); const [more, setMore] = useState<'idle' | 'loading' | 'error'>('idle');
  const search = useRef<{ params: URLSearchParams; controller: AbortController } | null>(null); const sentinel = useRef<HTMLLIElement | null>(null);
  const roleId = role?.id ?? ''; const filtersKey = JSON.stringify(role?.cast_filters ?? {}); const filtered = Boolean(role && hasRoleCastFilters(role.cast_filters));
  useEffect(() => {
    const term = query.trim(); const controller = new AbortController();
    // m38: the server lists only people who fit the slot's role (show_all keeps everyone, labelled).
    const params = new URLSearchParams({ include_unknown: 'true', workspace_id: context.workspaceId, limit: String(LIBRARY_PAGE), ...(roleId ? { role_id: roleId } : {}), ...(showAll ? { show_all: 'true' } : {}), ...(term ? { q: term } : {}) });
    const url = `/api/v1/candidates?${params}`;
    const show = (result: Envelope<LibraryCandidate[]>) => {
      setItems(result.data); setCursor(result.page?.next_cursor ?? null);
      setHidden((result as unknown as { role_filter?: { hidden_count: number | null } }).role_filter?.hidden_count ?? null); setState('idle'); };
    // Package F: a search already made in this tab shows at once; otherwise it runs ~120 ms after typing stops.
    const cached = castSearchCache.get(url) !== undefined;
    const timer = setTimeout(() => {
      setState('loading'); setCursor(null); setMore('idle');
      search.current = { params, controller };
      cachedRead(castSearchCache, url, () => api<LibraryCandidate[]>(url, { signal: controller.signal }) as Promise<Envelope<unknown[]>>).then(result => show(result as Envelope<LibraryCandidate[]>))
        .catch(reason => { if (!controller.signal.aborted) { setError(errorMessage(reason)); setState('error'); } });
    }, cached ? 0 : CAST_SEARCH_DELAY_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, context.workspaceId, roleId, filtersKey, showAll]);
  const loadMore = useCallback(() => {
    const current = search.current; if (!current || !cursor || more === 'loading' || state !== 'idle' || current.controller.signal.aborted) return;
    setMore('loading'); const params = new URLSearchParams(current.params); params.set('cursor', cursor);
    api<LibraryCandidate[]>(`/api/v1/candidates?${params}`, { signal: current.controller.signal }).then(result => {
      if (search.current !== current) return;
      setItems(previous => { const seen = new Set(previous.map(item => item.id)); return [...previous, ...result.data.filter(item => !seen.has(item.id))]; });
      // A repeated cursor or an empty page ends the list instead of asking again forever.
      const next = result.page?.next_cursor ?? null; setCursor(next && next !== cursor && result.data.length ? next : null); setMore('idle'); })
      .catch(() => { if (!current.controller.signal.aborted) setMore('error'); });
  }, [cursor, more, state]);
  useEffect(() => {
    const node = sentinel.current; if (!node || !cursor || more !== 'idle' || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) loadMore(); }, { rootMargin: '0px 0px 160px 0px' });
    observer.observe(node); return () => observer.disconnect();
  }, [cursor, more, loadMore, items.length]);
  async function place(candidate: LibraryCandidate) {
    const name = candidate.facts.name ?? 'This person';
    const fit = candidate.role_fit ? parseRoleFit(candidate.role_fit) : null;
    const override = await confirmFit(confirm, { fits: filtered && fit ? fit.fits : null, reason: fit ? roleFitReason(fit) : '' }, name, role); if (override === null) return;
    onDone(true); castSearchCache.clear();
    void commands.run({ label: `Add ${name}`, done: `${name} added to the project and to ${slotLabel}.`, run: async send => {
      const poolId = candidate.membership?.workspace_candidate_id ?? (await send<WorkspaceCandidateAdded>(`library:${candidate.id}`, `/api/v1/workspaces/${encode(context.workspaceId)}/candidates`, 'POST',
        { candidate_id: candidate.id, slot_id: slotId, ...(override ? { override_requirements: true } : {}) })).id;
      return addPerson(context, roleId, slotId, poolId, position, name, slotLabel, override).run(send);
    } });
  }
  if (state === 'error') return <p className="small text-warn" role="alert">{error}</p>;
  return <><ul className="se-list se-people" aria-busy={state === 'loading'}>{items.map(candidate => { const fit = candidate.role_fit; const view: FitView = filtered && fit ? { fits: fit.fits, reason: fit.fits ? '' : roleFitReason(fit) } : { fits: null, reason: '' };
    const poolId = candidate.membership?.workspace_candidate_id; const entry = poolId ? presence.get(poolId) : undefined; const here = Boolean(entry?.slotIds.has(slotId)); const where = presenceLabel(entry, slotId);
    return <li key={candidate.id}>
    <button type="button" className="se-list-item" data-nofit={view.fits === false || undefined} data-here={here || undefined} disabled={commands.busy || here} aria-disabled={here || undefined}
      title={here ? `${candidate.facts.name ?? 'This person'} is already on this slide. A person is on a slide once; add them to another slide instead.` : undefined} onClick={() => { if (!here) void place(candidate); }}>
      <span className="se-avatar"><CandidatePortrait candidateId={candidate.id} name={candidate.facts.name} hint={{ photo: candidate.portrait_photo, frameAssetId: candidate.portrait_frame_asset_id }} /></span>
      <PickerName candidateId={candidate.id} name={candidate.facts.name} nameAr={candidate.name_ar} found={candidate} fallback="Unnamed person" castingId={candidate.facts.casting_id} detail={view.fits === false ? view.reason : [personDetails(candidate.facts), candidate.membership && !where ? 'In project' : ''].filter(Boolean).join(' · ') || ' '}
        extra={where ? <span className="se-presence" data-here={here || undefined}>{where}</span> : null} />
      <FitBadge view={view} /><span className="se-add">{here ? 'Added' : 'Add'}</span></button></li>; })}
    {state === 'idle' && !items.length && <li className="small muted">{filtered && !showAll ? `No one in the Cast Library fits ${role?.name ?? 'this role'}${query.trim() ? ' with that name' : ''}.` : 'No one matches. Try another name or casting ID.'}</li>}
    {state === 'idle' && cursor && <li ref={sentinel} className="se-library-more">
      <button type="button" className="button button-small button-quiet" disabled={more === 'loading'} onClick={loadMore}>{more === 'loading' ? 'Loading more…' : more === 'error' ? 'Couldn’t load more · Try again' : 'Show more'}</button></li>}</ul>
    {filtered && (showAll || (hidden ?? 0) > 0) && <HiddenToggle hidden={hidden ?? 0} showAll={showAll} onToggle={() => setShowAll(!showAll)} />}</>;
}

/** The people tray under the slide: everyone in the project who is on no slide yet, with how they fit this slide's role.
 * "Add here" places them on the current slot as Option; any card can also be dragged onto the slide or onto a slide in
 * the strip. Collapsing it gives the slide the whole height. */
/** `tabs` (package N extension point): drawn in place of the "People" title while open, to switch to the project cast panel. */
export function PeopleTray({ page, pages = [], goTo, context, library = true, onPeople, collapsed, onToggle, tabs }: { page: StagePage | null; pages?: readonly StagePage[]; goTo?: (key: string) => void; context: CastingContext; library?: boolean; onPeople: () => void; collapsed: boolean; onToggle: () => void; tabs?: ReactNode }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const confirm = useConfirm(); const fit = useFit(); const source = draft.source!;
  const open = !collapsed; const [everyone, setEveryone] = useState(false); const [showAll, setShowAll] = useState(false);
  // Off a slot slide (cover, closing, scene divider) "Add to…" lists the deck's slots instead of a dead button.
  const [choosing, setChoosing] = useState<string | null>(null);
  const profiles = usePoolProfiles(source.pool, source.candidates);
  const availability = useProjectAvailability(context.workspaceId);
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
    void commands.run(addPerson(context, slot.role_id, slot.id, poolId, laneDefaultPosition(), name, slot.label, override));
  }
  // Each slot once, in print order, with the page it starts on.
  const seenSlots = new Set<string>();
  const slotPages = pages.flatMap(item => { const id = slotOf(item); const row = id ? source.slots.find(entry => entry.id === id) : null;
    if (!id || !row || seenSlots.has(id)) return []; seenSlots.add(id); return [{ key: item.key, slot: row, role: fit.roles.find(entry => entry.id === row.role_id) ?? null }]; });
  async function addTo(poolId: string, name: string, target: (typeof slotPages)[number]) {
    const override = await confirmFit(confirm, fitView(fit.fits, source.pool.find(item => item.id === poolId)?.candidate_id ?? '', target.role), name, target.role); if (override === null) return;
    setChoosing(null); goTo?.(target.key);
    void commands.run(addPerson(context, target.slot.role_id, target.slot.id, poolId, laneDefaultPosition(), name, target.slot.label, override));
  }
  const unplaced = source.pool.filter(item => !placed.has(item.id)).length;
  // The tray is the right-hand panel, mirroring the slide strip: collapsed it is a slim column with the toggle and the count.
  return <section className="se-tray" data-open={open || undefined} aria-label="People tray">
    <header className="se-tray-head">
      {open && <>{tabs ?? <b>People</b>}<span className="se-rail-count" title={`${unplaced} not on any slide`}>{unplaced}</span></>}
      <button type="button" className="se-rail-toggle" aria-expanded={open} aria-label={open ? 'Hide the people panel' : 'Show the people panel'} title={open ? 'Hide people' : 'Show people'} onClick={onToggle}><Icon name="panel-right" /></button>
      {!open && <span className="se-rail-count" title={`${unplaced} ${unplaced === 1 ? 'person' : 'people'} not on any slide`}>{unplaced}</span>}
    </header>
    {open && <><p className="se-tray-sub small muted">{unplaced} not on any slide</p>
      <div className="segmented se-tray-scope" role="group" aria-label="Who to show"><button type="button" aria-pressed={!everyone} onClick={() => setEveryone(false)}>Not on a slide</button><button type="button" aria-pressed={everyone} title="Everyone in the project" onClick={() => setEveryone(true)}>Everyone</button></div>
      {slot && filtered && <p className="se-tray-fit small muted">{showAll ? 'Everyone' : 'People who fit'} <b>{role?.name}</b>{hidden.length > 0 && <> · <button type="button" className="link-button" onClick={() => setShowAll(!showAll)}>{showAll ? 'only people who fit' : `show ${hidden.length} who don’t`}</button></>}</p>}</>}
    {open && <ul className="se-tray-list">{people.map(({ item, profile, view }) => { const name = profile?.facts.name ?? 'Loading…'; const picture = poolPicture(item);
      return <li key={item.id} className="se-tray-card" data-nofit={view.fits === false || undefined} draggable={commands.canWrite} onDragStart={(event: DragEvent) => { event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ poolId: item.id, name })); event.dataTransfer.effectAllowed = 'copy'; }}>
        <span className="se-tray-picture">{picture ? <SignedImg src={`/api/v1/media/${encode(picture)}/content`} alt="" loading="lazy" /> : <CandidatePortrait candidateId={item.candidate_id} name={profile?.facts.name ?? null} />}</span>
        <span className="se-tray-name" title={name}>{name}<AvailabilityDot item={availability.items.get(item.id)} className="se-tray-avail" /></span>
        <span className="se-tray-meta">{[profile?.facts.age_or_range, profile?.facts.city].filter(Boolean).join(' · ') || ' '}</span>
        <FitBadge view={view} />
        {slot ? <button type="button" className="se-tray-add" disabled={commands.busy || !commands.canWrite} aria-label={`Add here: ${name} to ${slot.label}`}
          onClick={() => void addHere(item.id, name, view)}><Icon name="plus" />Add here</button>
          : slotPages.length > 0 && <button type="button" className="se-tray-add" disabled={!commands.canWrite} aria-expanded={choosing === item.id}
            aria-label={`Add to… a slot: ${name}`} title="Choose the slot to add them to"
            onClick={() => setChoosing(choosing === item.id ? null : item.id)}><Icon name="plus" />Add to…</button>}
        {!slot && choosing === item.id && <ul className="se-tray-slots" aria-label={`Slots for ${name}`}>{slotPages.map(target => {
          const here = source.assignments.some(row => row.slot_id === target.slot.id && row.workspace_candidate_id === item.id);
          const slotView = fitView(fit.fits, item.candidate_id, target.role);
          const people = source.assignments.filter(row => row.slot_id === target.slot.id && !row.archived).length;
          return <li key={target.slot.id}><button type="button" className="se-list-item" disabled={here || commands.busy} title={here ? `${name} is already on this slot` : undefined} onClick={() => void addTo(item.id, name, target)}>
            <span className="se-person"><b>{target.slot.label || target.role?.name || 'Slot'}</b><span className="small muted">{here ? 'Already here' : people ? `${people} ${people === 1 ? 'person' : 'people'}` : 'Open'}</span></span>
            <FitBadge view={slotView} /></button></li>; })}</ul>}
      </li>; })}
      {!people.length && <li className="se-tray-empty small muted">{hidden.length ? `Nobody here fits ${role?.name ?? 'this role'}. ${library ? 'Add people who fit from the Cast Library, or show everyone.' : 'Show everyone, or upload people who fit.'}` : everyone ? 'Everyone in the project is on this slide.' : library ? 'Everyone in the project is on a slide. Upload or add more from the Cast Library.' : 'Everyone in the project is on a slide. Upload or add more people.'}</li>}</ul>}
    {open && <footer className="se-tray-foot">
      {slot && <button type="button" className="se-rail-action" onClick={() => fit.openRequirements(slot.role_id)}><Icon name="edit" />Requirements</button>}
      <button type="button" className="se-rail-action" onClick={onPeople}><Icon name="upload" />{library ? 'Upload or add from Library' : 'Upload or add people'}</button></footer>}
  </section>;
}

/** A picker row's name with the matched part marked, why it matched (by sound, Arabic name, casting ID) and the
 * cast search badge slot (package F; package D adds "In this presentation"). */
function PickerName({ candidateId, name, nameAr = null, castingId, detail, fallback = 'Loading…', extra = null, found }: { candidateId: string; name: string | null; nameAr?: string | null; castingId: string | null; detail: string; fallback?: string; extra?: ReactNode;
  found?: Pick<LibraryCandidate, 'match' | 'other_profiles'> }) {
  // c17: a Library search row carries the database's reason and the person's other profiles (same labels as the Library).
  const person = useMemo(() => ({ id: candidateId, name, name_ar: nameAr, casting_id: castingId, match: found?.match, other_profiles: found?.other_profiles }), [candidateId, name, nameAr, castingId, found?.match, found?.other_profiles]);
  const match = useCastSearchMatch(person);
  return <span className="se-person"><b dir="auto">{name ? <MatchedText text={name} field="name" match={match} /> : fallback}</b>
    <MatchReason match={match} person={person} link={false} /><CastSearchBadge candidateId={candidateId} /><span className="small muted">{detail}</span>{extra}</span>;
}
