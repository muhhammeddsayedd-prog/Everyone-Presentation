'use client';

import { useId, useRef, useState } from 'react';
import type { Candidate, WorkspaceCandidateAdded } from '@eps/domain';
import { PROFILE_FIELDS, PROFILE_GROUPS, type CandidateProfile as Profile } from '../../../packages/domain/src/profile';
import { api, ApiError, errorMessage, mutation, type Actor } from './api';
import { ErrorNotice } from './Feedback';
import { Icon } from './Icon';
import { Control, initialInput, profileChanges, type Draft, type InputState } from './candidate/CandidateProfile';
import { emptyCandidateFacts } from './CandidateFactsEditor';
import { SideSheet, type SheetPlace } from './slide-editor/SideSheet';
import { useConfirm } from './ui/Confirm';
import { useUnsavedEditor } from './ui/UnsavedChanges';
import { LocalDraftNotice, useLocalDraft } from './local-draft';

/** Age is asked once, in the basics, and written to both the card fact and the profile. */
const BASIC_PROFILE_KEYS = new Set(['age_years']);
type Step = { candidate: Candidate | null; profileSaved: boolean };

/** "Add manually" (owner 2026-12-02): a stacked side sheet with the basics and the structured profile — dropdowns,
 * checkboxes, units and size systems. Only what is entered is saved; everything else stays "Not provided". Saving
 * creates the person, saves the profile, then adds them to this project. A retry after a partial failure continues from
 * the step that failed and never creates the person twice. */
export function ManualCandidateSheet({ workspaceId, actor, onClose, onAdded, place }: { workspaceId: string; actor: Actor; onClose: () => void; onAdded: (added: WorkspaceCandidateAdded) => void; place?: SheetPlace }) {
  const confirm = useConfirm(); const formId = useId();
  const [name, setName] = useState(''); const [castingId, setCastingId] = useState(''); const [gender, setGender] = useState(''); const [age, setAge] = useState(''); const [city, setCity] = useState('');
  const [drafts, setDrafts] = useState<Record<string, Draft>>({}); const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const step = useRef<Step>({ candidate: null, profileSaved: false });
  const createIntent = useRef<{ body: string; init: RequestInit } | null>(null); const addKey = useRef<string | null>(null);
  const dirty = !!(name || castingId || gender || age || city || Object.keys(drafts).length);
  const ageNumber = age.trim() === '' ? null : Number(age.replace(',', '.'));
  const ageInvalid = ageNumber !== null && !(Number.isInteger(ageNumber) && ageNumber >= 0 && ageNumber <= 110);

  function setDraft(key: string, input: InputState) { setDrafts(current => ({ ...current, [key]: { mode: 'set', input } })); setErrors(current => { const next = { ...current }; delete next[key]; return next; }); }

  async function addToProject(candidate: Candidate, override = false): Promise<boolean> {
    addKey.current ??= crypto.randomUUID();
    try {
      const result = await api<WorkspaceCandidateAdded>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/candidates`, { method: 'POST', headers: { 'Idempotency-Key': addKey.current },
        body: JSON.stringify({ candidate_id: candidate.id, ...(override ? { override_requirements: true } : {}) }) });
      onAdded(result.data); return true;
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409 && reason.code === 'ROLE_REQUIREMENTS_NOT_MET' && !override) {
        addKey.current = null;
        if (await confirm({ title: `${candidate.facts.name ?? 'This person'} fits no open role`, description: `${reason.message} Add them anyway?`, confirmLabel: 'Add anyway', cancelLabel: 'Keep in Library only' }))
          return addToProject(candidate, true);
        return true; // Saved in the Cast Library; the producer chose not to add them here.
      }
      throw reason;
    }
  }

  async function save(): Promise<void> {
    if (ageInvalid) { setError('Age must be a whole number of years between 0 and 110.'); throw new Error('invalid'); }
    const profileDrafts = { ...drafts, ...(ageNumber !== null ? { age_years: { mode: 'set', input: { ...initialInput(PROFILE_FIELDS.find(field => field.key === 'age_years')!, null, null), text: String(ageNumber) } } as Draft } : {}) };
    const { changes, errors: invalid } = profileChanges(profileDrafts);
    setErrors(invalid); if (Object.keys(invalid).length) { setError('Check the highlighted fields.'); throw new Error('invalid'); }
    // A new person has no other sources: empty fields need no explicit "Not provided".
    const values = changes.filter(change => change.action === 'set');
    setBusy(true); setError('');
    try {
      if (!step.current.candidate) {
        const facts = { ...emptyCandidateFacts(), name: name.trim() || null, casting_id: castingId.trim() || null, stated_gender: gender || null, city: city.trim() || null,
          age_or_range: ageNumber !== null ? `${ageNumber} years` : null };
        const body = JSON.stringify({ facts }); if (createIntent.current?.body !== body) createIntent.current = { body, init: mutation('POST', { facts }) };
        step.current = { candidate: (await api<Candidate>('/api/v1/candidates', createIntent.current.init)).data, profileSaved: false };
      }
      const candidate = step.current.candidate!;
      if (!step.current.profileSaved && values.length) {
        const path = `/api/v1/candidates/${encodeURIComponent(candidate.id)}/profile`;
        const profile = (await api<Profile>(path)).data;
        await api<Profile>(path, mutation('PATCH', { row_version: profile.row_version, changes: values }));
      }
      step.current.profileSaved = true;
      await addToProject(candidate);
      setName(''); setCastingId(''); setGender(''); setAge(''); setCity(''); setDrafts({});
      onClose();
    } catch (reason) {
      const created = step.current.candidate;
      setError(created ? `${created.facts.name ?? 'The person'} was saved in the Cast Library, but ${step.current.profileSaved ? 'was not added to this project' : 'the profile was not saved'}: ${errorMessage(reason)} Retry to finish.` : errorMessage(reason));
      throw reason;
    } finally { setBusy(false); }
  }
  const discard = () => { setName(''); setCastingId(''); setGender(''); setAge(''); setCity(''); setDrafts({}); setErrors({}); };
  useUnsavedEditor('manual-candidate-sheet', { scope: 'editor:manual-candidate', label: 'the new person', dirty: dirty && !busy, save, discard });
  // c23: inside Kylon, the typed entry survives the panel closing (components/local-draft.tsx).
  const kept = useLocalDraft(`manual:${workspaceId}`, { name, castingId, gender, age, city, drafts }, dirty && !step.current.candidate);
  function restoreKept() { const value = kept.take(); if (!value) return; setName(value.name); setCastingId(value.castingId); setGender(value.gender); setAge(value.age); setCity(value.city); setDrafts(value.drafts ?? {}); }
  const canSave = actor.capabilities?.includes('cast.write') && actor.capabilities?.includes('workspaces.write');

  return <SideSheet mode="Cast" icon="plus" title="Add manually" description="Enter only what the person supplied. Anything left empty stays “Not provided”. Only height is ever shown on slides from the profile." onClose={onClose} place={place}
    footer={<div className="button-row manual-sheet-foot"><button type="submit" form={formId} className="button button-primary" disabled={busy || !canSave}>{busy ? 'Saving…' : step.current.candidate ? 'Retry and add to project' : 'Save and add to project'}</button>
      <button type="button" className="button" disabled={busy} onClick={onClose}>Cancel</button>{!canSave && <span className="small muted">You can’t add people with your current permissions.</span>}</div>}>
    <form id={formId} className="manual-sheet stack-lg" onSubmit={event => { event.preventDefault(); void save().catch(() => undefined); }}>
      {error && <ErrorNotice message={error} />}
      {kept.offered && <LocalDraftNotice onRestore={restoreKept} onDiscard={kept.drop} />}
      <fieldset className="manual-sheet-group" disabled={busy || !!step.current.candidate}>
        <legend>Basics</legend>
        <div className="manual-sheet-grid">
          <div className="field"><label htmlFor={`${formId}-name`}>Name</label><input id={`${formId}-name`} dir="auto" maxLength={4000} placeholder="Not provided" value={name} onChange={event => setName(event.target.value)} data-autofocus /></div>
          <div className="field"><label htmlFor={`${formId}-id`}>Casting ID</label><input id={`${formId}-id`} dir="auto" maxLength={4000} placeholder="Not provided" value={castingId} onChange={event => setCastingId(event.target.value)} /></div>
          <div className="field"><label htmlFor={`${formId}-gender`}>Gender (as stated)</label><select id={`${formId}-gender`} value={gender} onChange={event => setGender(event.target.value)}><option value="">Not provided</option><option value="Female">Female</option><option value="Male">Male</option></select></div>
          <div className="field"><label htmlFor={`${formId}-age`}>Age (years)</label><input id={`${formId}-age`} inputMode="numeric" placeholder="Not provided" value={age} aria-invalid={ageInvalid || undefined} onChange={event => setAge(event.target.value)} />{ageInvalid && <span className="field-hint text-warn">A whole number from 0 to 110.</span>}</div>
          <div className="field"><label htmlFor={`${formId}-city`}>City</label><input id={`${formId}-city`} dir="auto" maxLength={4000} placeholder="Not provided" value={city} onChange={event => setCity(event.target.value)} /></div>
        </div>
      </fieldset>
      {PROFILE_GROUPS.map(group => { const fields = PROFILE_FIELDS.filter(field => field.group === group.key && !BASIC_PROFILE_KEYS.has(field.key)); if (!fields.length) return null;
        return <fieldset key={group.key} className="manual-sheet-group" disabled={busy || step.current.profileSaved} data-profile-group={group.key}>
          <legend>{group.label}{group.internal_note && <span className="badge badge-outline" title={group.internal_note}><Icon name="lock" />Internal</span>}</legend>
          <div className="manual-sheet-grid">{fields.map(field => <ManualField key={field.key} field={field} draft={drafts[field.key]} error={errors[field.key]} onInput={input => setDraft(field.key, input)} />)}</div>
        </fieldset>; })}
    </form>
  </SideSheet>;
}

function ManualField({ field, draft, error, onInput }: { field: (typeof PROFILE_FIELDS)[number]; draft: Draft | undefined; error?: string; onInput: (input: InputState) => void }) {
  const id = useId(); const input = draft?.mode === 'set' ? draft.input : initialInput(field, null, null);
  return <div className={`field manual-field manual-field-${field.type}`} data-profile-editor={field.key}>
    <label htmlFor={id}>{field.label}{field.unit ? ` (${field.unit})` : ''}</label>
    <Control id={id} field={field} input={input} update={patch => onInput({ ...input, ...patch })} />
    {error && <span className="field-hint text-warn" role="alert">{error}</span>}
  </div>;
}
