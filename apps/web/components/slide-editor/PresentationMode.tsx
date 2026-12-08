'use client';

import { useContext, useState, type CSSProperties, type FormEvent } from 'react';
import type { Assignment } from '../../../../packages/domain/src/casting-types';
import type { Candidate, CandidateFacts, WorkspaceCandidate } from '../../../../packages/domain/src/candidate-types';
import { api, ApiError } from '../api';
import { Icon } from '../Icon';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { freshAssignment, freshSlot } from './casting-ops';
import { useCommands, type Command, type Send } from './commands';
import type { PersonTarget, Rect } from './hit-map';
import { Popover } from './Popover';
import { ReplacePicture } from './ReplacePicture';
import { useWorkspaceSheets } from './sheets/WorkspaceSheets';
import { FitContext } from './CastMode';
import { fitView } from './cast-people';
import type { LayerContext } from './SlideEditor';

const encode = encodeURIComponent;
const box = (rect: Rect): CSSProperties => ({ left: rect.x, top: rect.y, width: rect.w, height: rect.h });
// Cards print only the name (owner decision 2026-12-06; the age no longer prints), so only the name is edited on the slide.
type Field = 'name_or_id';
const FACT: Record<Field, keyof CandidateFacts> = { name_or_id: 'name' };
const LABEL: Record<Field, string> = { name_or_id: 'Name' };
const provided = (value: string | null | undefined) => value && !/^(?:not provided|pending)$/iu.test(value.trim()) ? value.trim() : '';

/** Deck wording: only these slides change; the Cast Library keeps its facts. An empty value returns to the library fact. */
function deckWording(workspaceId: string, was: Assignment, changes: Partial<Record<Field, string>>, name: string): Command {
  const write = (wording: Record<string, string | null>, key: string) => async (send: Send) => {
    const row = await freshAssignment(workspaceId, was.id); if (!row) throw new Error('This person is no longer on the slide.');
    await send(key, `/api/v1/assignments/${encode(row.id)}`, 'PATCH', { row_version: row.row_version, slide_wording: { ...row.slide_wording, ...wording } });
  };
  const next = Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, value?.trim() ? value.trim() : null]));
  const previous = Object.fromEntries(Object.keys(changes).map(key => [key, (was.slide_wording as Record<string, string | undefined>)[key] ?? null]));
  return { label: `Wording for ${name}`, done: 'Saved for this deck only. The Cast Library is unchanged.', run: async send => { await write(next, 'wording')(send); return { run: write(previous, 'undo-wording') }; } };
}
/** Cast Library fact: the person changes everywhere (every project, every future version); saved versions keep theirs. */
function libraryFacts(candidateId: string, changes: Partial<Record<Field, string>>, name: string): Command {
  const write = (patch: Partial<CandidateFacts>, key: string) => async (send: Send) => {
    const candidate = (await api<Candidate>(`/api/v1/candidates/${encode(candidateId)}`)).data;
    await send(key, `/api/v1/candidates/${encode(candidateId)}`, 'PATCH', { row_version: candidate.row_version, facts: { ...candidate.facts, ...patch } });
  };
  const patch = Object.fromEntries(Object.entries(changes).map(([key, value]) => [FACT[key as Field], value?.trim() ? value.trim() : null])) as Partial<CandidateFacts>;
  return { label: `Facts for ${name}`, done: 'Saved to the Cast Library. Saved versions keep what they printed.', run: async send => {
    const before = (await api<Candidate>(`/api/v1/candidates/${encode(candidateId)}`)).data.facts;
    const undo = Object.fromEntries(Object.keys(patch).map(key => [key, before[key as keyof CandidateFacts]])) as Partial<CandidateFacts>;
    await write(patch, 'facts')(send); return { run: write(undo, 'undo-facts') };
  } };
}
function markReviewed(candidateId: string, name: string): Command {
  return { label: `Review facts for ${name}`, done: `${name}’s facts are confirmed as Reviewed. This does not approve the casting.`, run: async send => {
    const candidate = (await api<Candidate>(`/api/v1/candidates/${encode(candidateId)}`)).data;
    await send('reviewed', `/api/v1/candidates/${encode(candidateId)}/reviewed`, 'POST', { row_version: candidate.row_version });
  } };
}
function slotNote(roleId: string, slotId: string, from: string | null, to: string | null): Command {
  // The note is written over the version read just before saving, so a note changed elsewhere since this one was opened
  // (a colleague or Claude) would be overwritten silently: that is refused as a conflict, and the slide shows the latest.
  const write = (value: string | null, key: string, expected: string | null) => async (send: Send) => { const slot = await freshSlot(roleId, slotId);
    if (((slot as { presentation_note?: string | null }).presentation_note ?? null) !== expected) throw new ApiError(409, 'STALE_RESOURCE_VERSION', 'The slide note changed since you opened it.');
    await send(key, `/api/v1/slots/${encode(slotId)}`, 'PATCH', { row_version: slot.row_version, presentation_note: value }); };
  return { label: to ? 'Slide note' : 'Remove slide note', done: to ? 'Slide note saved. It prints highlighted on this slot’s last page.' : 'Slide note removed.', run: async send => { await write(to, 'note', from)(send); return { run: write(from, 'undo-note', to) }; } };
}

type Open = { kind: 'caption' | 'reviewed' | 'alerts' | 'replace'; person: PersonTarget } | { kind: 'note'; anchor: Rect } | null;
interface PersonRecord { assignment: Assignment | null; pool: WorkspaceCandidate | null; candidate: Candidate | null }
function usePersonRecord() {
  const source = useWorkspaceDraft()!.source!;
  return (person: PersonTarget): PersonRecord => {
    const assignment = person.slide.assignment_id ? source.assignments.find(row => row.id === person.slide.assignment_id) ?? null : null;
    const pool = assignment ? source.pool.find(row => row.id === assignment.workspace_candidate_id) ?? null : null;
    return { assignment, pool, candidate: pool ? source.candidates[pool.candidate_id] ?? null : null };
  };
}
export const personName = (person: PersonTarget) => provided(person.slide.fields.name_or_id) || 'Unnamed person';
export const isReviewed = (candidate: Candidate | null | undefined) => candidate?.review_status === 'reviewed';

/** One thing to look at for a person on the slide. Only what needs attention is listed; nothing listed, no icon. */
interface Alert { key: 'reviewed' | 'name' | 'picture' | 'fit'; text: string; detail: string; action: string | null }

/** What prints on a slide and is edited where it prints: captions (deck wording or Cast Library facts), one alerts icon
 * per picture (facts not reviewed, missing name or age, no picture, doesn't fit) and the slot's slide note. Drawn above
 * the cast cards, so these spots open their own forms. */
export function PresentationLayer({ layer, workspaceId }: { layer: LayerContext; workspaceId: string }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const source = draft.source!; const [open, setOpen] = useState<Open>(null); const record = usePersonRecord();
  const sheets = useWorkspaceSheets();
  const fit = useContext(FitContext);
  const alertsOf = (person: PersonTarget): Alert[] => {
    const { assignment, pool, candidate } = record(person); if (!assignment) return [];
    const list: Alert[] = [];
    if (candidate && !isReviewed(candidate)) list.push({ key: 'reviewed', text: 'Facts not reviewed', detail: 'Confirm the person’s facts are correct. This does not approve the casting.', action: 'Review facts' });
    const worded = (assignment.slide_wording as Record<string, string | null | undefined> | null)?.name_or_id;
    if (!provided(candidate?.facts.name) && !provided(worded)) list.push({ key: 'name', text: 'No name', detail: candidate?.facts.casting_id ? `The slide shows the casting ID ${candidate.facts.casting_id}.` : 'The slide has no name to show.', action: 'Add name' });
    if (person.placeholder) list.push({ key: 'picture', text: 'No picture', detail: 'The slide shows a silhouette.', action: 'Choose picture' });
    const roleId = source.slots.find(row => row.id === person.slide.slot_id)?.role_id; const role = fit?.roles.find(item => item.id === roleId);
    const view = fit && pool ? fitView(fit.fits, pool.candidate_id, role) : null;
    if (view?.fits === false) list.push({ key: 'fit', text: `Doesn’t fit ${role?.name ?? 'the role'}`, detail: view.reason, action: roleId ? 'See requirements' : null });
    return list;
  };
  if (!layer.targets) return null;
  const slotId = (layer.page.slides ?? [layer.page.slide]).find(slide => slide?.slot_id)?.slot_id ?? null; const slot = slotId ? source.slots.find(row => row.id === slotId) ?? null : null;
  const lastPageOfSlot = slot ? layer.deck.pages.filter(page => (page.slides ?? [page.slide]).some(slide => slide?.slot_id === slot.id)).at(-1)?.key === layer.page.key : false;
  const note = layer.targets.fields.find(field => field.field === 'presentation.note')?.rect ?? null;
  const notePlace = note ?? (slot && lastPageOfSlot ? { x: layer.stage.width * 0.01, y: layer.stage.height * 0.935, w: Math.min(200, layer.stage.width * 0.22), h: 26 } : null);
  return <>
    {layer.targets.people.map(person => { const name = personName(person); const alerts = alertsOf(person);
      const showing = open?.kind === 'alerts' && open.person.source === person.source;
      return <span key={person.source} className="se-person-layer">
        {(person.name || person.details) && <button type="button" className="se-hit se-field" style={box({ x: person.card.x, y: (person.name ?? person.details)!.y, w: person.card.w, h: (person.details ? person.details.y + person.details.h : person.name!.y + person.name!.h) - (person.name ?? person.details)!.y })}
          aria-label={`Caption of ${name}. Edit name`} onClick={() => setOpen({ kind: 'caption', person })} />}
        {person.photo && alerts.length > 0 && <button type="button" className="se-alert" style={{ left: person.photo.x + person.photo.w - 6, top: person.photo.y + 6 }}
          aria-label={`${alerts.length} ${alerts.length === 1 ? 'alert' : 'alerts'} for ${name}`} title={alerts.map(alert => alert.text).join(' · ')} aria-expanded={showing}
          onClick={() => setOpen(showing ? null : { kind: 'alerts', person })}>
          <span aria-hidden="true">{alerts.length > 1 ? alerts.length : '!'}</span></button>}
      </span>; })}
    {notePlace && slot && (note ? <button type="button" className="se-hit se-field" style={box(note)} aria-label="Slide note. Edit" onClick={() => setOpen({ kind: 'note', anchor: note })} />
      : <button type="button" className="se-hit se-plus-pill" style={box(notePlace)} onClick={() => setOpen({ kind: 'note', anchor: notePlace })}><span aria-hidden="true">+</span>Slide note</button>)}
    {open?.kind === 'caption' && (() => { const { assignment, candidate } = record(open.person); return assignment && candidate &&
      <Popover anchor={open.person.card} bounds={layer.stage} label={`Caption of ${personName(open.person)}`} onClose={() => setOpen(null)} width={380}>
        <CaptionForm person={open.person} assignment={assignment} candidate={candidate} busy={commands.busy || !commands.canWrite}
          onSave={(scope, changes) => { setOpen(null); void commands.run(scope === 'deck' ? deckWording(workspaceId, assignment, changes, personName(open.person)) : libraryFacts(candidate.id, changes, personName(open.person))).then(ok => { if (ok && scope === 'library') draft.refresh(true); }); }} />
      </Popover>; })()}
    {open?.kind === 'alerts' && (() => { const roleId = source.slots.find(row => row.id === open.person.slide.slot_id)?.role_id;
      return <Popover anchor={open.person.photo ?? open.person.card} bounds={layer.stage} label={`Alerts · ${personName(open.person)}`} onClose={() => setOpen(null)} width={360}>
        <AlertList person={open.person} alerts={alertsOf(open.person)} busy={commands.busy || !commands.canWrite}
          onAction={alert => {
            if (alert.key === 'reviewed') setOpen({ kind: 'reviewed', person: open.person });
            else if (alert.key === 'name') setOpen({ kind: 'caption', person: open.person });
            else if (alert.key === 'fit' && roleId) { setOpen(null); fit?.openRequirements(roleId); }
            else if (alert.key === 'picture') { const pool = record(open.person).pool;
              if (sheets && pool) { setOpen(null); sheets.open({ kind: 'replace', id: pool.id, label: personName(open.person) }); } else setOpen({ kind: 'replace', person: open.person }); }
          }} />
      </Popover>; })()}
    {open?.kind === 'replace' && (() => { const { pool } = record(open.person); return pool && <ReplacePicture pool={pool} name={personName(open.person)} onClose={() => setOpen(null)} onPinned={() => setOpen(null)} />; })()}
    {open?.kind === 'reviewed' && <Popover anchor={open.person.photo ?? open.person.card} bounds={layer.stage} label={`Review facts · ${personName(open.person)}`} onClose={() => setOpen(null)} width={360}>
      <ReviewFacts person={open.person} onDone={() => setOpen(null)} /></Popover>}
    {open?.kind === 'note' && slot && <Popover anchor={open.anchor} bounds={layer.stage} label="Slide note" onClose={() => setOpen(null)} width={380} placement="below">
      <NoteForm initial={slot.presentation_note ?? ''} busy={commands.busy || !commands.canWrite} onSave={(value, opened) => { setOpen(null); void commands.run(slotNote(slot.role_id, slot.id, opened, value)); }} />
    </Popover>}
  </>;
}

/** The alerts of one person, each with the way to resolve it. "No picture" opens Replace picture. */
function AlertList({ person, alerts, busy, onAction }: { person: PersonTarget; alerts: Alert[]; busy: boolean; onAction: (alert: Alert) => void }) {
  if (!alerts.length) return <div className="se-pop-body"><h3>{personName(person)}</h3><p className="small"><Icon name="check" /> Nothing needs attention.</p></div>;
  return <div className="se-pop-body"><h3>{personName(person)}</h3>
    <ul className="se-alerts">{alerts.map(alert => <li key={alert.key} data-kind={alert.key}>
      <span className="se-alerts-dot" aria-hidden="true" />
      <span className="se-alerts-text"><b>{alert.text}</b><span className="small muted">{alert.detail}</span></span>
      {alert.action && <button type="button" className="button button-small" disabled={busy && alert.key !== 'fit'} onClick={() => onAction(alert)}>{alert.action}</button>}
    </li>)}</ul></div>;
}

/** The person's printed facts and the Reviewed confirmation (facts are correct; not a casting approval). */
export function ReviewFacts({ person, onDone }: { person: PersonTarget; onDone: () => void }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const { candidate } = usePersonRecord()(person);
  if (!candidate) return <div className="se-pop-body"><p className="small muted">This profile cannot be read.</p></div>;
  return <div className="se-pop-body"><h3>Review facts · {personName(person)}</h3>
    <dl className="se-facts">{(['name', 'age_or_range', 'city', 'languages'] as const).map(key => { const value = candidate.facts[key]; const text = Array.isArray(value) ? value.join(', ') : value;
      return <div key={key}><dt>{key === 'age_or_range' ? 'Age' : key[0].toUpperCase() + key.slice(1)}</dt><dd className={text ? '' : 'text-warn'}>{text || 'Not provided'}</dd></div>; })}</dl>
    <p className="small muted">“Reviewed” confirms these facts are correct. It does not approve the casting.</p>
    {isReviewed(candidate) ? <p className="small"><Icon name="check" /> Already reviewed.</p>
      : <button type="button" className="button button-primary button-small" disabled={commands.busy || !commands.canWrite} onClick={() => { onDone(); void commands.run(markReviewed(candidate.id, personName(person))).then(ok => { if (ok) draft.refresh(true); }); }}><Icon name="check" />Mark reviewed</button>}
  </div>;
}

function CaptionForm({ person, assignment, candidate, busy, onSave }: { person: PersonTarget; assignment: Assignment; candidate: Candidate; busy: boolean; onSave: (scope: 'deck' | 'library', changes: Partial<Record<Field, string>>) => void }) {
  const initial: Record<Field, string> = { name_or_id: provided(person.slide.fields.name_or_id) };
  const [values, setValues] = useState(initial); const [scope, setScope] = useState<'deck' | 'library'>('deck');
  const changed = (Object.keys(values) as Field[]).filter(key => values[key] !== initial[key]);
  function submit(event: FormEvent) { event.preventDefault(); if (!changed.length) return; onSave(scope, Object.fromEntries(changed.map(key => [key, values[key]]))); }
  const worded = Object.keys(assignment.slide_wording ?? {}).length > 0;
  return <form className="se-pop-body" onSubmit={submit}><h3>Caption</h3>
    {(Object.keys(LABEL) as Field[]).map(key => <label key={key} className="field"><span>{LABEL[key]}</span><input value={values[key]} placeholder="Not provided" disabled={busy} onChange={event => setValues(current => ({ ...current, [key]: event.target.value }))} /></label>)}
    <fieldset className="se-scope"><legend>Save to</legend>
      <label><input type="radio" name="scope" checked={scope === 'deck'} onChange={() => setScope('deck')} /><span><b>This deck’s wording</b><small>Only these slides. The Cast Library keeps {candidate.facts.name ?? 'the person'}’s facts.</small></span></label>
      <label><input type="radio" name="scope" checked={scope === 'library'} onChange={() => setScope('library')} /><span><b>Cast Library fact</b><small>Corrects the person everywhere, in every project. Saved versions keep what they printed.</small></span></label></fieldset>
    {worded && scope === 'library' && <p className="small text-warn">This deck already has its own wording for this person; it keeps showing that wording until it is cleared.</p>}
    <div className="se-pop-actions"><button type="submit" className="button button-primary button-small" disabled={busy || !changed.length}>Save</button></div>
  </form>;
}

function NoteForm({ initial, busy, onSave }: { initial: string; busy: boolean; onSave: (value: string | null, opened: string | null) => void }) {
  // The note as it was when the form opened: saving is checked against it, even if the slide refreshed meanwhile.
  const [value, setValue] = useState(initial); const [opened] = useState(initial.trim() ? initial : null);
  function submit(event: FormEvent) { event.preventDefault(); const next = value.trim(); onSave(next ? next : null, opened); }
  return <form className="se-pop-body" onSubmit={submit}><h3>Slide note</h3>
    <label className="field"><span>Prints highlighted on this slot’s last page</span><textarea value={value} onChange={event => setValue(event.target.value)} maxLength={500} rows={3} autoFocus disabled={busy} /></label>
    <p className="small muted">Too long for one line? The layout check reports it before generating; nothing is cut silently.</p>
    <div className="se-pop-actions"><button type="submit" className="button button-primary button-small" disabled={busy}>Save note</button>
      {initial && <button type="button" className="button button-small" disabled={busy} onClick={() => onSave(null, opened)}>Remove note</button>}</div></form>;
}
