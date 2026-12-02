'use client';

import { useState, type CSSProperties, type FormEvent } from 'react';
import type { Assignment } from '../../../../packages/domain/src/casting-types';
import type { Candidate, CandidateFacts, WorkspaceCandidate } from '../../../../packages/domain/src/candidate-types';
import { api } from '../api';
import { Icon } from '../Icon';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { freshAssignment, freshSlot, listAll } from './casting-ops';
import { useCommands, type Command, type Send } from './commands';
import type { PersonTarget, Rect } from './hit-map';
import { Popover } from './Popover';
import type { LayerContext } from './SlideEditor';

const encode = encodeURIComponent;
const box = (rect: Rect): CSSProperties => ({ left: rect.x, top: rect.y, width: rect.w, height: rect.h });
type Field = 'name_or_id' | 'age_or_range' | 'height_measurements';
const FACT: Record<Field, keyof CandidateFacts> = { name_or_id: 'name', age_or_range: 'age_or_range', height_measurements: 'height_measurements' };
const LABEL: Record<Field, string> = { name_or_id: 'Name', age_or_range: 'Age', height_measurements: 'Height' };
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
  const write = (value: string | null, key: string) => async (send: Send) => { const slot = await freshSlot(roleId, slotId); await send(key, `/api/v1/slots/${encode(slotId)}`, 'PATCH', { row_version: slot.row_version, presentation_note: value }); };
  return { label: to ? 'Slide note' : 'Remove slide note', done: to ? 'Slide note saved. It prints highlighted on this slot’s last page.' : 'Slide note removed.', run: async send => { await write(to, 'note')(send); return { run: write(from, 'undo-note') }; } };
}
function pinFrame(pool: WorkspaceCandidate, assetId: string, name: string): Command {
  const write = (body: Record<string, unknown>, key: string) => async (send: Send) => {
    const row = (await listAll<WorkspaceCandidate>(`/api/v1/workspaces/${encode(pool.workspace_id)}/candidates`)).find(item => item.id === pool.id) ?? pool;
    await send(key, `/api/v1/workspace-candidates/${encode(pool.id)}`, 'PATCH', { row_version: row.row_version, ...body });
  };
  return { label: `Picture for ${name}`, done: `Picture chosen for ${name} in this project.`, run: async send => {
    await write({ portrait_asset_id: assetId, portrait_source: 'frame', media_selection_state: 'pinned' }, 'picture')(send);
    if (pool.portrait_asset_id && pool.portrait_source) return { run: write({ portrait_asset_id: pool.portrait_asset_id, portrait_source: pool.portrait_source, media_selection_state: 'pinned' }, 'undo-picture') };
  } };
}

type Open = { kind: 'caption' | 'reviewed'; person: PersonTarget } | { kind: 'note'; anchor: Rect } | null;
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

/** What prints on a slide and is edited where it prints: captions (deck wording or Cast Library facts), the Reviewed
 * chip on each picture and the slot's slide note. Drawn above the cast cards, so these spots open their own forms. */
export function PresentationLayer({ layer, workspaceId }: { layer: LayerContext; workspaceId: string }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const source = draft.source!; const [open, setOpen] = useState<Open>(null); const record = usePersonRecord();
  if (!layer.targets) return null;
  const slotId = (layer.page.slides ?? [layer.page.slide]).find(slide => slide?.slot_id)?.slot_id ?? null; const slot = slotId ? source.slots.find(row => row.id === slotId) ?? null : null;
  const lastPageOfSlot = slot ? layer.deck.pages.filter(page => (page.slides ?? [page.slide]).some(slide => slide?.slot_id === slot.id)).at(-1)?.key === layer.page.key : false;
  const note = layer.targets.fields.find(field => field.field === 'presentation.note')?.rect ?? null;
  const notePlace = note ?? (slot && lastPageOfSlot ? { x: layer.stage.width * 0.01, y: layer.stage.height * 0.935, w: Math.min(200, layer.stage.width * 0.22), h: 26 } : null);
  return <>
    {layer.targets.people.map(person => { const { candidate } = record(person); const reviewed = isReviewed(candidate); const name = personName(person);
      const height = provided(person.slide.fields.height_measurements);
      return <span key={person.source} className="se-person-layer">
        {person.photo && <button type="button" className={`se-review ${reviewed ? 'se-review-ok' : 'se-review-no'}`} style={{ left: person.photo.x + 6, top: person.photo.y + 6 }} onClick={() => setOpen({ kind: 'reviewed', person })}>
          <Icon name={reviewed ? 'check' : 'alert'} />{reviewed ? 'Reviewed' : 'Facts not reviewed'}</button>}
        {(person.name || person.details) && <button type="button" className="se-hit se-field" style={box({ x: person.card.x, y: (person.name ?? person.details)!.y, w: person.card.w, h: (person.details ? person.details.y + person.details.h : person.name!.y + person.name!.h) - (person.name ?? person.details)!.y })}
          aria-label={`Caption of ${name}. Edit name, age or height`} onClick={() => setOpen({ kind: 'caption', person })} />}
        {!height && <button type="button" className="se-hit se-ghost-fact" style={{ left: person.card.x + person.card.w / 2, top: person.card.y + person.card.h + 4 }} onClick={() => setOpen({ kind: 'caption', person })}><span aria-hidden="true">+</span> Height · Not provided</button>}
      </span>; })}
    {notePlace && slot && (note ? <button type="button" className="se-hit se-field" style={box(note)} aria-label="Slide note. Edit" onClick={() => setOpen({ kind: 'note', anchor: note })} />
      : <button type="button" className="se-hit se-plus-pill" style={box(notePlace)} onClick={() => setOpen({ kind: 'note', anchor: notePlace })}><span aria-hidden="true">+</span>Slide note</button>)}
    {open?.kind === 'caption' && (() => { const { assignment, candidate } = record(open.person); return assignment && candidate &&
      <Popover anchor={open.person.card} bounds={layer.stage} label={`Caption of ${personName(open.person)}`} onClose={() => setOpen(null)} width={380}>
        <CaptionForm person={open.person} assignment={assignment} candidate={candidate} busy={commands.busy || !commands.canWrite}
          onSave={(scope, changes) => { setOpen(null); void commands.run(scope === 'deck' ? deckWording(workspaceId, assignment, changes, personName(open.person)) : libraryFacts(candidate.id, changes, personName(open.person))).then(ok => { if (ok && scope === 'library') draft.refresh(true); }); }} />
      </Popover>; })()}
    {open?.kind === 'reviewed' && <Popover anchor={open.person.photo ?? open.person.card} bounds={layer.stage} label={`Review facts · ${personName(open.person)}`} onClose={() => setOpen(null)} width={360}>
      <ReviewFacts person={open.person} onDone={() => setOpen(null)} /></Popover>}
    {open?.kind === 'note' && slot && <Popover anchor={open.anchor} bounds={layer.stage} label="Slide note" onClose={() => setOpen(null)} width={380} placement="below">
      <NoteForm initial={slot.presentation_note ?? ''} busy={commands.busy || !commands.canWrite} onSave={value => { setOpen(null); void commands.run(slotNote(slot.role_id, slot.id, slot.presentation_note ?? null, value)); }} />
    </Popover>}
  </>;
}

/** The person's printed facts and the Reviewed confirmation (facts are correct; not a casting approval). */
export function ReviewFacts({ person, onDone }: { person: PersonTarget; onDone: () => void }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const { candidate } = usePersonRecord()(person);
  if (!candidate) return <div className="se-pop-body"><p className="small muted">This profile cannot be read.</p></div>;
  return <div className="se-pop-body"><h3>Review facts · {personName(person)}</h3>
    <dl className="se-facts">{(['name', 'age_or_range', 'height_measurements', 'city', 'languages'] as const).map(key => { const value = candidate.facts[key]; const text = Array.isArray(value) ? value.join(', ') : value;
      return <div key={key}><dt>{key === 'age_or_range' ? 'Age' : key === 'height_measurements' ? 'Height' : key[0].toUpperCase() + key.slice(1)}</dt><dd className={text ? '' : 'text-warn'}>{text || 'Not provided'}</dd></div>; })}</dl>
    <p className="small muted">“Reviewed” confirms these facts are correct. It does not approve the casting.</p>
    {isReviewed(candidate) ? <p className="small"><Icon name="check" /> Already reviewed.</p>
      : <button type="button" className="button button-primary button-small" disabled={commands.busy || !commands.canWrite} onClick={() => { onDone(); void commands.run(markReviewed(candidate.id, personName(person))).then(ok => { if (ok) draft.refresh(true); }); }}><Icon name="check" />Mark reviewed</button>}
  </div>;
}

/** The person's picture in this project, chosen from their video frames. */
export function PicturePicker({ person, onDone }: { person: PersonTarget; onDone: () => void }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const { pool, candidate } = usePersonRecord()(person);
  const media = candidate ? draft.source!.media[candidate.id] ?? [] : [];
  const frames = media.flatMap(item => item.available_frames.map(frame => frame.asset_id));
  if (!pool) return <div className="se-pop-body"><p className="small muted">This person is no longer on the slide.</p></div>;
  return <div className="se-pop-body"><h3>Picture of {personName(person)}</h3>
    {frames.length ? <ul className="se-frames">{frames.slice(0, 12).map(asset => <li key={asset}><button type="button" className="se-frame" aria-pressed={pool.portrait_asset_id === asset} aria-label={pool.portrait_asset_id === asset ? 'Chosen frame' : 'Use this frame'} disabled={commands.busy || !commands.canWrite}
      onClick={() => { onDone(); void commands.run(pinFrame(pool, asset, personName(person))); }}><img src={`/api/v1/media/${encode(asset)}/content`} alt="" /></button></li>)}</ul>
      : <p className="small muted">No video frames are available yet. Archive photos, uploads and frame extraction are under People &amp; uploads.</p>}
    <p className="small muted">Framing is automatic so every face sits the same on the page. The choice is for this project only.</p></div>;
}

function CaptionForm({ person, assignment, candidate, busy, onSave }: { person: PersonTarget; assignment: Assignment; candidate: Candidate; busy: boolean; onSave: (scope: 'deck' | 'library', changes: Partial<Record<Field, string>>) => void }) {
  const initial = { name_or_id: provided(person.slide.fields.name_or_id), age_or_range: provided(person.slide.fields.age_or_range), height_measurements: provided(person.slide.fields.height_measurements) };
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

function NoteForm({ initial, busy, onSave }: { initial: string; busy: boolean; onSave: (value: string | null) => void }) {
  const [value, setValue] = useState(initial);
  function submit(event: FormEvent) { event.preventDefault(); const next = value.trim(); onSave(next ? next : null); }
  return <form className="se-pop-body" onSubmit={submit}><h3>Slide note</h3>
    <label className="field"><span>Prints highlighted on this slot’s last page</span><textarea value={value} onChange={event => setValue(event.target.value)} maxLength={500} rows={3} autoFocus disabled={busy} /></label>
    <p className="small muted">Too long for one line? The layout check reports it before generating; nothing is cut silently.</p>
    <div className="se-pop-actions"><button type="submit" className="button button-primary button-small" disabled={busy}>Save note</button>
      {initial && <button type="button" className="button button-small" disabled={busy} onClick={() => onSave(null)}>Remove note</button>}</div></form>;
}
