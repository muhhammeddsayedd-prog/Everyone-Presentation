'use client';
import { Icon } from './Icon';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useDraftValue } from './workspace/WorkspaceDraftProvider';
import { draftKey } from './workspace/draft-review';
import type { ResizeSlots, Role, Slot } from '@eps/domain';
import { api, ApiError, errorMessage } from './api';
import { ErrorNotice } from './Feedback';
import { buildResizeRequest, readSlotPage, retainSlotIntent, type SlotIntent } from './role-slots-form';
import { CastingRetirementReview } from './CastingRetirementReview';
import { PresentationNoteField } from './PresentationNoteField';

interface Props {
  role: Role;
  canWrite: boolean;
  onRoleSaved: (role: Role) => void;
  onWorkspaceChanged: () => void;
  onDirtyChange: (id: string, dirty: boolean) => void;
  onRetired?: (resourceId: string, label: string) => void;
}
type SaveState = 'idle' | 'saving' | 'saved' | 'failed';
interface PageState { slots: Slot[]; nextCursor: string | null; loaded: boolean; loading: boolean; stale: boolean; error: string }
interface CountReview { text: string; selected: string[]; rowVersion: number; headcount: number | null }
export type SlotsModel = ReturnType<typeof useRoleSlots>;

/**
 * A role's people count and its slots (c15 role sheet, owner 2026-12-10). One count control lives in the role's brief
 * card ({@link HeadcountControl}); the Slots tab ({@link RoleSlotsPanel}) lists the slots and, when the count goes down,
 * asks which slots to archive. Both read this one model, so there is a single count review and one resize request.
 * Slots are read only when they are needed (the Slots tab opens or a lower count needs choosing): raising the count
 * or answering "How many?" needs no slot list. The caller keys the editor by workspace and role, so a new role starts
 * clean.
 */
export function useRoleSlots({ role, canWrite, onRoleSaved, onWorkspaceChanged, onDirtyChange, onRetired }: Props) {
  const [page, setPage] = useState<PageState>({ slots: [], nextCursor: null, loaded: false, loading: false, stale: true, error: '' });
  const pageRef = useRef(page);
  const [requested, setRequested] = useState(false);
  const [review, setReview] = useState<CountReview | null>(null);
  const [countState, setCountState] = useState<SaveState>('idle');
  const [countError, setCountError] = useState('');
  const [picked, setPicked] = useState<number | null>(null);
  const [retirementInput, setRetirementInput] = useState<ResizeSlots | null>(null);
  const [dirtyLabels, setDirtyLabels] = useState<string[]>([]);
  /** "Other" was chosen for a role whose brief gives no count: the stepper shows in place of the quick answers. */
  const [manual, setManual] = useState(false);
  const alive = useRef(true);
  const currentRole = useRef(role);
  const loading = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const countRequest = useRef<AbortController | null>(null);
  const countPending = useRef(false);
  const intent = useRef<SlotIntent<ResizeSlots> | null>(null);
  useEffect(() => { currentRole.current = role; }, [role]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; loading.current?.abort(); countRequest.current?.abort(); }; }, []);
  const commitPage = useCallback((next: PageState) => { pageRef.current = next; setPage(next); }, []);
  const loadPage = useCallback(async (cursor: string | null, replace: boolean) => {
    const request = ++sequence.current;
    loading.current?.abort();
    const controller = new AbortController(); loading.current = controller;
    const timeout = setTimeout(() => controller.abort(), 20_000);
    commitPage({ ...pageRef.current, loading: true, stale: replace || pageRef.current.stale, error: '' });
    try {
      const result = await api<Slot[]>(`/api/v1/roles/${encodeURIComponent(role.id)}/slots?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { signal: controller.signal });
      if (!alive.current || request !== sequence.current) return;
      const next = readSlotPage(role.id, result, replace ? [] : pageRef.current.slots, cursor);
      commitPage({ ...next, loaded: true, loading: false, stale: false, error: '' });
    } catch (error) {
      if (alive.current && request === sequence.current) commitPage({ ...pageRef.current, loading: false,
        error: controller.signal.aborted ? 'Loading slots timed out. Try again.' : errorMessage(error) });
    } finally { clearTimeout(timeout); }
  }, [role.id, commitPage]);
  const ensureLoaded = useCallback(() => { setRequested(true); }, []);
  useEffect(() => { if (requested) void loadPage(null, true); }, [requested, loadPage]);
  const dirtyId = `${role.id}:slots`;
  useEffect(() => {
    onDirtyChange(dirtyId, review !== null || countState === 'saving');
    return () => onDirtyChange(dirtyId, false);
  }, [dirtyId, review, countState, onDirtyChange]);
  const labelDirtyChanged = useCallback((id: string, dirty: boolean) => {
    setDirtyLabels(current => dirty ? current.includes(id) ? current : [...current, id] : current.filter(value => value !== id));
    onDirtyChange(id, dirty);
  }, [onDirtyChange]);
  const labelSaved = useCallback((slot: Slot) => {
    if (!alive.current) return;
    commitPage({ ...pageRef.current, slots: pageRef.current.slots.map(current => current.id === slot.id && current.row_version <= slot.row_version ? slot : current) });
    onWorkspaceChanged();
  }, [commitPage, onWorkspaceChanged]);

  const text = review?.text ?? String(role.headcount ?? 1);
  const selected = review?.selected ?? [];
  const baseline = review ? review.headcount : role.headcount;
  const desired = /^[1-9][0-9]*$/u.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null;
  const excess = desired === null ? 0 : Math.max(0, (baseline ?? 1) - desired);
  const complete = page.loaded && !page.stale && page.nextCursor === null;
  let body: ResizeSlots | null = null;
  let reviewMessage = '';
  try { body = buildResizeRequest({ ...role, headcount: baseline, row_version: review?.rowVersion ?? role.row_version }, text, selected, page.slots, complete); }
  catch (error) { reviewMessage = errorMessage(error); }
  const changed = baseline === null || desired !== baseline;
  const busy = !canWrite || countState === 'saving' || retirementInput !== null || dirtyLabels.length > 0;
  // Raising the count needs no slot list; lowering it needs every slot loaded and the ones to archive chosen.
  const countDisabled = busy || (excess > 0 && (page.loading || page.stale)) || !body || !changed;
  function editCount(value: string) {
    setReview(current => ({ text: value, selected: [], rowVersion: current?.rowVersion ?? role.row_version, headcount: current ? current.headcount : role.headcount }));
    setCountState('idle'); setCountError('');
    const next = Number.parseInt(value, 10);
    if (Number.isSafeInteger(next) && next < (role.headcount ?? 1)) ensureLoaded();
  }
  function step(delta: number) { editCount(String(Math.max(1, (Number.parseInt(text, 10) || (delta > 0 ? 0 : 2)) + delta))); }
  function chooseSlot(slotId: string, checked: boolean) {
    setReview(current => ({ text, rowVersion: current?.rowVersion ?? role.row_version, headcount: current ? current.headcount : role.headcount,
      selected: checked ? [...(current?.selected ?? []), slotId] : (current?.selected ?? []).filter(id => id !== slotId) }));
    setCountState('idle'); setCountError('');
  }
  function resetCount() { setReview(null); setManual(false); setCountState('idle'); setCountError(''); intent.current = null; }
  function countSaved(data: Role, submitted: ResizeSlots) {
    if (!data || typeof data !== 'object' || data.id !== role.id || data.workspace_id !== role.workspace_id || data.headcount !== submitted.desired_count
      || !Number.isSafeInteger(data.row_version) || data.row_version <= submitted.row_version || data.archived !== false) {
      throw new Error('The saved count response could not be verified. Retry the same change to confirm it.');
    }
    if (data.row_version < currentRole.current.row_version) throw new Error('This count was saved earlier, but the role changed again. Reset the count review to the latest saved details.');
    setReview(null); setManual(false); setRetirementInput(null); intent.current = null; setCountState('saved');
    onRoleSaved(data); if (submitted.retire_slot_ids?.length) onRetired?.(role.id, 'slot reduction'); onWorkspaceChanged();
    if (requested) void loadPage(null, true);
  }
  async function send(payload: ResizeSlots) {
    if (countPending.current) return;
    countPending.current = true;
    const submitted = retainSlotIntent(intent.current, payload, () => crypto.randomUUID()); intent.current = submitted;
    const controller = new AbortController(); countRequest.current = controller;
    const timeout = setTimeout(() => controller.abort(), 20_000);
    setCountState('saving'); setCountError('');
    try {
      const result = await api<Role>(`/api/v1/roles/${encodeURIComponent(role.id)}/slots/resize`, {
        method: 'POST', signal: controller.signal, headers: { 'Idempotency-Key': submitted.key }, body: JSON.stringify(submitted.body),
      });
      if (!alive.current) return;
      countSaved(result.data, submitted.body);
    } catch (error) {
      if (alive.current) {
        setCountState('failed');
        setCountError(error instanceof ApiError && error.code === 'ASSIGNMENT_RETIREMENT_UNAVAILABLE'
          ? 'Assignment records are present. Slot retirement is unavailable until assignment handling is connected.'
          : controller.signal.aborted ? 'The request timed out. Retry this same change to confirm the saved result.' : errorMessage(error));
      }
    } finally { clearTimeout(timeout); countPending.current = false; setPicked(null); if (countRequest.current === controller) countRequest.current = null; }
  }
  /** Saves the reviewed count. A lower count first opens the casting-removal review for the chosen slots. */
  function saveCount() {
    if (countDisabled || !body) return;
    if (excess > 0) { setRetirementInput(structuredClone(body)); return; }
    void send(body);
  }
  /** One-tap answer for a role whose brief gives no count (one provisional slot, so the count only grows). */
  function choose(count: number) {
    if (busy || role.headcount !== null) return;
    setPicked(count);
    void send({ row_version: role.row_version, desired_count: count, retire_slot_ids: [] });
  }
  /** Retries whatever failed last: the reviewed count, or the same one-tap answer (same idempotency key). */
  function retry() { if (review) saveCount(); else if (intent.current) void send(intent.current.body); }
  function enterOther() { setManual(true); editCount('5'); }
  return { role, canWrite, page, ensureLoaded, loadPage, review, text, selected, excess, complete, reviewMessage, changed, countState, countError,
    countDisabled, busy, picked, retirementInput, setRetirementInput, countSaved, dirtyLabels, labelDirtyChanged, labelSaved, manual, enterOther,
    editCount, step, chooseSlot, resetCount, saveCount, choose, retry };
}

/** The brief card's single count control: "[− N +] people". A changed count is saved with one press (or Enter); a lower
 * count first asks which slots to archive in the Slots tab. */
export function HeadcountControl({ model, onChooseSlots }: { model: SlotsModel; onChooseSlots: () => void }) {
  const countId = useId();
  const input = useRef<HTMLInputElement>(null);
  const { text, review, excess, countState, countDisabled, changed, manual } = model;
  // "Other" hands the number to the person: select it so typing replaces it.
  useEffect(() => { if (manual) input.current?.select(); }, [manual]);
  const dirty = review !== null && changed;
  const locked = !model.canWrite || countState === 'saving' || model.retirementInput !== null;
  function commit() { if (excess > 0) onChooseSlots(); else model.saveCount(); }
  return <div className="re-people" data-dirty={dirty || undefined} data-state={countState}>
    <label className="sr-only" htmlFor={countId}>Required people</label>
    <div className="re-stepper">
      <button type="button" aria-label="Decrease required people" disabled={locked || (Number.parseInt(text, 10) || 0) <= 1} onClick={() => model.step(-1)}><Icon name="minus" /></button>
      <input id={countId} ref={input} inputMode="numeric" pattern="[0-9]*" value={text} disabled={locked} size={Math.max(1, text.length)}
        aria-invalid={Boolean(review && model.reviewMessage && excess === 0)} autoComplete="off"
        onChange={event => model.editCount(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); commit(); }
          if (event.key === 'Escape' && review) { event.preventDefault(); event.stopPropagation(); model.resetCount(); }
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); model.step(event.key === 'ArrowUp' ? 1 : -1); }
        }} />
      <button type="button" aria-label="Increase required people" disabled={locked} onClick={() => model.step(1)}><Icon name="plus" /></button>
    </div>
    <span className="re-people-unit" aria-hidden="true">{text === '1' ? 'person' : 'people'}</span>
    {dirty && <span className="re-people-commit">
      {excess > 0
        ? <button type="button" className="re-commit" disabled={locked} aria-label="Choose slots to remove" onClick={onChooseSlots}>Choose slots</button>
        : <button type="button" className="re-commit" disabled={countDisabled} aria-label="Save required count" onClick={() => model.saveCount()}>{countState === 'saving' ? 'Saving…' : 'Save'}</button>}
      <button type="button" className="re-commit-undo" disabled={countState === 'saving'} aria-label="Reset count review" data-tip="Keep the saved count" onClick={model.resetCount}><Icon name="close" /></button>
    </span>}
    <span className="sr-only" role="status" aria-live="polite">{countState === 'saving' ? 'Saving count…' : countState === 'failed' ? 'Count save failed' : countState === 'saved' ? 'Count saved' : ''}</span>
  </div>;
}

const QUICK_COUNTS = [1, 2, 3, 4];
/** "How many?" for a role whose brief gives no count: four one-tap answers and Other (the stepper). */
export function HeadcountPrompt({ model, reason, label }: { model: SlotsModel; reason?: string; label: string }) {
  const saving = model.countState === 'saving';
  return <div className="re-prompt" role="group" aria-label={`Required people for ${label}`}>
    <span className="re-prompt-dot" aria-hidden="true" />
    <span className="re-prompt-q">How many?{reason && <span className="sr-only"> {reason}</span>}</span>
    <span className="re-prompt-answers">
      {QUICK_COUNTS.map(count => <button key={count} type="button" className="re-count-pick" disabled={model.busy} aria-label={`${count} ${count === 1 ? 'person' : 'people'}`}
        aria-busy={saving && model.picked === count || undefined} onClick={() => model.choose(count)}>{count}</button>)}
      <button type="button" className="re-count-other" disabled={model.busy} onClick={model.enterOther}>Other</button>
    </span>
  </div>;
}

/** The Slots tab: one row per slot (label editable in place), the reduction choice when the count goes down, and each
 * slot's presentation note. Count wording lives only in the brief card. */
export function RoleSlotsPanel({ model }: { model: SlotsModel }) {
  const { role, canWrite, page, excess, selected, complete, review, reviewMessage, countState, retirementInput, dirtyLabels } = model;
  const provisional = role.headcount === null;
  return <section aria-label={`Slots for ${role.name || 'unnamed role'}`} className="role-slots rs" data-role-id={role.id}>
    <fieldset className="presentation-read-lock rs-lock" disabled={retirementInput !== null}>
      {excess > 0 && <fieldset className="rs-reduce" disabled={!canWrite || countState === 'saving' || !complete || page.loading}>
        <legend>Choose slots to archive</legend>
        <p className="rs-reduce-help">Pick {excess} to go from {role.headcount ?? 1} to {model.text}. The others keep their labels and order.</p>
        {!complete && <p className="small muted" role="status">Loading every slot…</p>}
        {complete && <div className="rs-reduce-list">{page.slots.map((slot, index) => <label className="rs-reduce-item" key={slot.id}>
          <input type="checkbox" checked={selected.includes(slot.id)} onChange={event => model.chooseSlot(slot.id, event.target.checked)} />
          <span className="rs-num" aria-hidden="true">{index + 1}</span><span className="rs-reduce-name">{slot.label || 'Unnamed slot'}</span></label>)}</div>}
        <div className="rs-reduce-foot">
          <span className="small muted" role="status" aria-live="polite">{selected.length} of {excess} selected</span>
          <button type="button" className="button button-quiet button-small" disabled={countState === 'saving'} onClick={model.resetCount}>Keep {role.headcount ?? 1}</button>
          <button type="button" className="button button-small" disabled={model.countDisabled} onClick={model.saveCount}>Review slot reduction</button>
        </div>
      </fieldset>}
      {review && reviewMessage && !page.loading && excess === 0 && <p className="field-error small">{reviewMessage}</p>}
      {dirtyLabels.length > 0 && review && <p className="small muted">Save or discard label edits before changing the count.</p>}
      {page.loading && !page.loaded && <ol className="rs-list" aria-hidden="true">{Array.from({ length: Math.min(6, role.headcount ?? 1) }, (_, index) => <li key={index} className="rs-row rs-skeleton"><span className="rs-num">{index + 1}</span><span /></li>)}</ol>}
      {page.loading && <span className="sr-only" role="status" aria-live="polite">Loading slots…</span>}
      {page.stale && page.loaded && !page.loading && <p className="notice small">These are the last loaded slots. Reload saved slots before editing.</p>}
      {page.error && <ErrorNotice message={page.error} retry={() => void model.loadPage(page.stale ? null : page.nextCursor, page.stale)} />}
      {page.slots.length > 0 && !(excess > 0 && complete) && <ol className="rs-list">{page.slots.map((slot, index) => <SlotLabelEditor key={slot.id} slot={slot} number={index + 1} provisional={provisional}
        canWrite={canWrite && countState !== 'saving' && !page.stale} onSaved={model.labelSaved} onDirtyChange={model.labelDirtyChanged} />)}</ol>}
      {page.loaded && page.slots.length === 0 && !page.stale && <p className="notice small" role="status">No active slots were returned. Reload the saved role before changing its count.</p>}
      {page.slots.some(slot => Object.hasOwn(slot, 'presentation_note')) && <details className="slot-notes rs-notes"><summary>Slot presentation notes</summary>{page.slots.map(slot => <PresentationNoteField key={`${slot.id}:${slot.row_version}`} record={slot}
        path={`/api/v1/slots/${encodeURIComponent(slot.id)}`} label={`Note for ${slot.label || 'unnamed slot'}`} canWrite={canWrite && countState !== 'saving' && !page.stale && !dirtyLabels.includes(`${slot.id}:label`)} onSaved={model.labelSaved} />)}</details>}
      {(page.nextCursor !== null || page.stale && page.loaded || page.error) && <div className="rs-foot">
        {page.nextCursor !== null && <button type="button" className="button button-small" disabled={page.loading || page.stale} onClick={() => void model.loadPage(page.nextCursor, false)}>Load more slots (up to 100)</button>}
        <button type="button" className="button button-quiet button-small" disabled={page.loading || countState === 'saving' || dirtyLabels.length > 0 || review !== null} onClick={() => void model.loadPage(null, true)}>Reload saved slots</button>
      </div>}
    </fieldset>
    {retirementInput && <CastingRetirementReview<Role> key={JSON.stringify(retirementInput)} workspaceId={role.workspace_id}
      scope={{ kind: 'slots', id: role.id, row_version: retirementInput.row_version, slot_ids: retirementInput.retire_slot_ids ?? [] }}
      scopeLabel="the selected slots and all their casting assignments" confirmLabel="Confirm archive selected slots" cancelLabel="Keep selected slots"
      request={{ path: `/api/v1/roles/${encodeURIComponent(role.id)}/slots/resize`, body: retirementInput }}
      onSaved={data => model.countSaved(data, retirementInput)} onCancel={() => model.setRetirementInput(null)} />}
  </section>;
}

/** One slot row: number, label (saved on Enter or when leaving the field; Escape discards) and a quiet save mark. */
function SlotLabelEditor({ slot, number, provisional, canWrite, onSaved, onDirtyChange }: { slot: Slot; number: number; provisional: boolean; canWrite: boolean; onSaved: (slot: Slot) => void; onDirtyChange: Props['onDirtyChange'] }) {
  const inputId = useId();
  const [edit, setEdit] = useState<{ label: string; rowVersion: number } | null>(null);
  const [state, setState] = useState<SaveState>('idle');
  const [error, setError] = useState('');
  const alive = useRef(true); const pending = useRef(false); const controller = useRef<AbortController | null>(null);
  const currentSlot = useRef(slot);
  const intent = useRef<SlotIntent<{ row_version: number; label: string }> | null>(null);
  useEffect(() => { currentSlot.current = slot; }, [slot]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); }; }, []);
  const dirtyId = `${slot.id}:label`;
  useDraftValue(draftKey.slotLabel(slot.id), edit?.label ?? slot.label, edit !== null && edit.label !== slot.label);
  useEffect(() => { onDirtyChange(dirtyId, edit !== null || state === 'saving'); return () => onDirtyChange(dirtyId, false); }, [dirtyId, edit, state, onDirtyChange]);
  async function save() {
    if (!canWrite || !edit || pending.current) return;
    pending.current = true;
    const submitted = retainSlotIntent(intent.current, { row_version: edit.rowVersion, label: edit.label }, () => crypto.randomUUID()); intent.current = submitted;
    const request = new AbortController(); controller.current = request; setState('saving'); setError('');
    const timeout = setTimeout(() => request.abort(), 20_000);
    try {
      const result = await api<Slot>(`/api/v1/slots/${encodeURIComponent(slot.id)}`, { method: 'PATCH', signal: request.signal,
        headers: { 'Idempotency-Key': submitted.key }, body: JSON.stringify(submitted.body) });
      if (!alive.current) return;
      const saved = readSlotPage(slot.role_id, { data: [result.data], page: { next_cursor: null } }, [], null).slots[0];
      if (saved.id !== slot.id || saved.label !== submitted.body.label || saved.row_version <= submitted.body.row_version) throw new Error('The saved label response could not be verified. Retry the same label to confirm it.');
      if (saved.row_version < currentSlot.current.row_version) throw new Error('This slot changed again after the save. Discard this edit and reload saved slots before trying again.');
      onSaved(saved);
      setEdit(current => current?.label === submitted.body.label ? null : current ? { ...current, rowVersion: saved.row_version } : null);
      intent.current = null; setState('saved');
    } catch (reason) { if (alive.current) { setError(request.signal.aborted ? 'The request timed out. Retry this same label to confirm the saved result.' : errorMessage(reason)); setState('failed'); } }
    finally { clearTimeout(timeout); pending.current = false; if (controller.current === request) controller.current = null; }
  }
  function discard() { setEdit(null); setError(''); setState('idle'); intent.current = null; }
  const mark = state === 'saving' ? 'Saving label…' : state === 'failed' ? 'Label save failed' : edit ? 'Unsaved label' : state === 'saved' ? 'Label saved' : '';
  return <li className="rs-row field slot-label-editor" data-slot-id={slot.id} data-state={edit && state !== 'saving' && state !== 'failed' ? 'dirty' : state} data-draft-focus={`slot:${slot.id}`} data-draft-field="slot_label">
    <span className="rs-num" aria-hidden="true">{number}</span>
    <label className="sr-only" htmlFor={inputId}>Label for {slot.label || 'unnamed slot'}</label>
    <input id={inputId} className="rs-label" value={edit?.label ?? slot.label} disabled={!canWrite} placeholder="Name this slot" dir="auto" autoComplete="off"
      onChange={event => { const label = event.target.value; setEdit(current => label === slot.label && !pending.current ? null : { label, rowVersion: current?.rowVersion ?? slot.row_version }); if (!pending.current) setState('idle'); setError(''); }}
      onBlur={() => { if (edit && state !== 'failed') void save(); }}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void save(); } if (event.key === 'Escape' && edit) { event.preventDefault(); event.stopPropagation(); discard(); } }} />
    {provisional && <span className="rs-badge" title="The brief gives no count. This slot keeps the role open.">Provisional</span>}
    <span className="rs-mark" role="status" aria-live="polite" data-state={state}>{state === 'saved' && !edit && <Icon name="check" />}<span className="sr-only">{mark}</span></span>
    {state === 'failed' && <span className="rs-row-actions"><button type="button" className="button button-small" onClick={() => void save()}>Save label</button>
      <button type="button" className="button button-quiet button-small" onClick={discard}>Discard label edit</button></span>}
    {error && <div className="rs-row-error"><ErrorNotice message={`The label save could not be confirmed. ${error}`} /></div>}
  </li>;
}
