'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Role, SpecsClarification } from '@eps/domain';
import { api, errorMessage, mutation } from './api';
import { ErrorNotice } from './Feedback';
import { rebaseRoleForm, roleForm, roleNoteFields, rolePatch, type RoleForm } from './specs-form';
import { RoleCastFilters } from './RoleCastFilters';
import { hasRoleCastFilters } from '../../../packages/domain/src/role-cast-filters';
import { RoleSlots } from './RoleSlots';
import { CastingRetirementReview } from './CastingRetirementReview';
import { Icon } from './Icon';
import { ActionMenu } from './ui/Menu';
import { useDraftValue } from './workspace/WorkspaceDraftProvider';
import { draftKey } from './workspace/draft-review';
import { PresentationNoteField } from './PresentationNoteField';

export function Clarifications({ entries, disabled, onChange, level = 4 }: { entries: SpecsClarification[]; disabled: boolean; onChange: (entries: SpecsClarification[]) => void; level?: 3 | 4 }) {
  if (!entries.length) return null;
  const Heading = level === 3 ? 'h3' : 'h4';
  return <div className="clarification-list"><Heading>Clarifications</Heading>{entries.map((entry, index) => <div className="clarification-entry" key={`${entry.field_path}/${entry.reason}/${index}`}>
    <label className="radio-line"><input type="checkbox" checked={entry.resolved} disabled={disabled} onChange={event => onChange(entries.map((item, position) => position === index ? { ...item, resolved: event.target.checked } : item))} />
      <span>{entry.resolved ? 'Clarified' : 'Needs clarification'}: {entry.reason}</span></label>
    {entry.source?.quote && <blockquote dir="auto">{entry.source.quote}</blockquote>}
    {entry.source?.page !== null && entry.source?.page !== undefined && <p className="small muted">Source page {entry.source.page}</p>}
  </div>)}</div>;
}

type NoteKey = typeof roleNoteFields[number][0];
const NOTE_PLACEHOLDER: Partial<Record<NoteKey, string>> = {
  appearance_performance: 'Look, energy, performance…', scene_references: 'One scene per line', shoot_dates: 'One date per line',
  location: 'Where the shoot is', availability_requirements: 'Days, fittings, travel…', other_instructions: 'Anything else for this role',
};
const PRESENTATION_NOTE = 'presentation_note';

/**
 * One role (cycle 13 redesign, owner 2026-12-06): the name and classification are the heading; open questions come
 * first and can be answered in place; Who fits shows only what is set; notes show only what the brief gave, with
 * the rest one "Add a note" away. The role saves itself (800 ms after a change), so there is one save state.
 */
export function RoleEditor({ role, index, canWrite, onSaved, onArchived, onWorkspaceChanged, onDirtyChange, onReload, onRetired, footer }: {
  role: Role; index?: number; canWrite: boolean; onSaved: (role: Role) => void; onArchived: (id: string) => void;
  onWorkspaceChanged: () => void; onDirtyChange: (id: string, dirty: boolean) => void; onReload: () => void;
  onRetired?: (resourceId: string, label: string) => void;
  /** Extra controls beside the save state (the start step's "Next role"). */
  footer?: ReactNode;
}) {
  const [form, setForm] = useState<RoleForm>(() => roleForm(role));
  const [previousRole, setPreviousRole] = useState(role);
  // Count confirmation can update clarification markers outside this editor.
  // Rebase before committing the render so pristine fields never autosave back.
  if (role !== previousRole) {
    setPreviousRole(role);
    setForm(current => rebaseRoleForm(current, roleForm(previousRole), role));
  }
  // The brief's own wording, kept from when the editor opened: once filters are saved the server rewrites those lines.
  const [brief] = useState(() => hasRoleCastFilters(role.cast_filters) ? null : role.requirements);
  const [saving, setSaving] = useState(false); const [error, setError] = useState(''); const [saved, setSaved] = useState(false);
  const [archiveReview, setArchiveReview] = useState(false); const archiving = archiveReview;
  const menuAnchor = useRef<HTMLDivElement>(null); const archiveCancelFocus = useRef(false);
  const intent = useRef<{ key: string; input: string } | null>(null);
  // Notes once shown stay shown (emptying one while typing must not make it vanish).
  const [added, setAdded] = useState<string[]>(() => roleNoteFields.filter(([field]) => form.requirements[field].trim()).map(([field]) => field)); const focusNote = useRef<string | null>(null);
  const dirty = JSON.stringify(rolePatch(form, role.row_version)) !== JSON.stringify(rolePatch(roleForm(role), role.row_version));
  useEffect(() => {
    onDirtyChange(role.id, dirty || saving || archiving);
    return () => onDirtyChange(role.id, false);
  }, [role.id, dirty, saving, archiving, onDirtyChange]);
  // The role's slides (headings and Pending requirement pages) follow unsaved edits.
  const draft = rolePatch(form, role.row_version);
  useDraftValue(draftKey.roleName(role.id), draft.name ?? role.name, dirty && draft.name !== role.name);
  useDraftValue(draftKey.roleCategory(role.id), draft.category ?? null, dirty && (draft.category ?? null) !== role.category);
  useDraftValue(draftKey.roleRequirements(role.id), draft.requirements ?? role.requirements, dirty && JSON.stringify(draft.requirements) !== JSON.stringify(role.requirements));
  useEffect(() => {
    if (archiveReview || !archiveCancelFocus.current) return;
    archiveCancelFocus.current = false;
    menuAnchor.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [archiveReview]);
  // A note added from the menu takes focus once it is on show.
  useEffect(() => {
    if (!focusNote.current) return;
    const field = document.getElementById(`role-${role.id}-${focusNote.current}`); if (!field) return;
    focusNote.current = null; field.focus();
  });
  async function save() {
    if (!canWrite || saving || archiving || !dirty) return;
    const submitted = form; const input = rolePatch(submitted, role.row_version); const serialized = JSON.stringify(input);
    if (intent.current?.input !== serialized) intent.current = { key: crypto.randomUUID(), input: serialized };
    setSaving(true); setError('');
    try {
      const result = await api<Role>(`/api/v1/roles/${encodeURIComponent(role.id)}`, { ...mutation('PATCH', input), signal: AbortSignal.timeout(20_000), headers: { 'Idempotency-Key': intent.current.key } });
      onSaved(result.data); onWorkspaceChanged();
      setForm(current => rebaseRoleForm(current, submitted, result.data));
      setSaved(true); intent.current = null;
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setSaving(false); }
  }
  useEffect(() => {
    if (!dirty || saving || archiving || error || !canWrite) return;
    const timer = setTimeout(() => { void save(); }, 800);
    return () => clearTimeout(timer);
  });
  function change(patch: Partial<RoleForm>) { setForm(current => ({ ...current, ...patch })); setSaved(false); }
  function resolve(index: number, resolved: boolean) { change({ clarifications: form.clarifications.map((item, position) => position === index ? { ...item, resolved } : item) }); }
  function archiveSaved(value: unknown) {
    const result = value as { success?: unknown; affected_ids?: unknown } | null;
    if (!result || result.success !== true || !Array.isArray(result.affected_ids) || !result.affected_ids.includes(role.id)) throw new Error('The role archive response could not be confirmed. Retry the same removal.');
    onRetired?.(role.id, 'role removal'); onArchived(role.id); onWorkspaceChanged();
  }
  function cancelArchive() { archiveCancelFocus.current = true; setArchiveReview(false); }
  function openSlots() {
    const slots = document.getElementById(`role-slots-${role.id}`) as HTMLDetailsElement | null; if (!slots) return;
    slots.open = true; slots.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    slots.querySelector('summary')?.focus();
  }
  const label = role.name || 'Unnamed role';
  const locked = !canWrite || archiving;
  const questions = form.clarifications.map((entry, position) => ({ entry, position }));
  const open = questions.filter(item => !item.entry.resolved); const answered = questions.filter(item => item.entry.resolved);
  // Notes on show: what the brief or a person wrote, plus any added here (kept while this editor is open).
  const notesShown = useMemo(() => roleNoteFields.filter(([field]) => form.requirements[field].trim() || added.includes(field)), [form.requirements, added]);
  const hasNoteField = Object.hasOwn(role, 'presentation_note');
  const presentationShown = hasNoteField && (Boolean(role.presentation_note?.trim()) || added.includes(PRESENTATION_NOTE));
  const missingNotes = roleNoteFields.filter(([field]) => !notesShown.some(([shown]) => shown === field));
  const state = error ? 'error' : saving || dirty ? 'pending' : saved ? 'saved' : undefined;
  return <article className="role-editor re" aria-label={`${label} requirements`} data-draft-focus={`role:${role.id}`}>
    <header className="re-head">
      {index !== undefined && <span className="re-index" aria-hidden="true">{String(index).padStart(2, '0')}</span>}
      <div className="re-title">
        <h3 className="sr-only">{label}</h3>
        <div className="re-name-wrap" data-draft-field="role_name"><label className="sr-only" htmlFor={`role-${role.id}-name`}>Role name</label>
          <input id={`role-${role.id}-name`} className="re-name" value={form.name} readOnly={locked} placeholder="Name this role" dir="auto" autoComplete="off" onChange={event => change({ name: event.target.value })} />
          {!locked && <Icon name="edit" />}</div>
        <div className="re-meta">
          <span className="re-class" data-draft-field="role_category"><label className="sr-only" htmlFor={`role-${role.id}-category`}>Classification</label>
            <input id={`role-${role.id}-category`} value={form.category} readOnly={locked} placeholder="Add classification" dir="auto" autoComplete="off" size={Math.max(form.category ? 6 : 19, form.category.length + 1)} onChange={event => change({ category: event.target.value })} /></span>
          <button type="button" className="re-count" data-provisional={role.headcount === null ? '' : undefined} onClick={openSlots}>
            <Icon name="people" />{role.headcount === null ? 'Count not stated' : `${role.headcount} ${role.headcount === 1 ? 'slot' : 'slots'}`}</button>
        </div>
      </div>
      <div className="re-side">
        {open.length > 0 && <span className="re-flag">{open.length} to answer</span>}
        {canWrite && <div ref={menuAnchor}><ActionMenu label={`${label} actions`} triggerClassName="icon-button icon-button-small" trigger={<Icon name="more" />} items={[
          { label: 'Individual slots', onSelect: openSlots },
          { kind: 'separator' },
          { label: 'Remove role', danger: true, disabled: saving || dirty || archiveReview, onSelect: () => setArchiveReview(true) },
        ]} /></div>}
      </div>
    </header>

    {open.length > 0 && <section className="re-needs" aria-label={`Questions about ${label}`}>
      <h4><span className="re-needs-dot" aria-hidden="true" />Needs you</h4>
      {open.map(({ entry, position }) => entry.field_path === 'headcount' && role.headcount === null
        ? <HeadcountQuestion key={`${entry.field_path}/${position}`} role={role} disabled={locked || dirty || saving} reason={entry.reason} onSaved={next => { onSaved(next); onWorkspaceChanged(); }} onOther={openSlots} />
        : <div className="re-question" key={`${entry.field_path}/${entry.reason}/${position}`}>
          <p dir="auto">{entry.reason}</p>
          {entry.source?.quote && <blockquote dir="auto">“{entry.source.quote}”{entry.source.page !== null && entry.source.page !== undefined && <span className="small muted"> · page {entry.source.page}</span>}</blockquote>}
          <div className="re-answers"><button type="button" className="button button-small" disabled={locked} onClick={() => resolve(position, true)}><Icon name="check" />Mark answered</button></div>
        </div>)}
    </section>}

    <RoleCastFilters value={form.cast_filters} disabled={locked} onChange={cast_filters => change({ cast_filters })} brief={brief}
      fitSummary={<RoleFitCount role={role} pending={dirty || saving} />} />

    <section className="re-notes" aria-labelledby={`role-${role.id}-notes`}>
      <div className="re-sec-head"><h4 id={`role-${role.id}-notes`}>On the slides</h4><p className="small muted">Printed as written. Notes never decide who fits.</p></div>
      {notesShown.length === 0 && !presentationShown && <p className="re-empty small">The brief gave no notes for this role. Anything missing prints as “Not provided”.</p>}
      <div className="re-note-list">
        {notesShown.map(([field, fieldLabel, multiple]) => <div className="field re-note" key={field} data-draft-field={`requirements.${field}`}>
          <label htmlFor={`role-${role.id}-${field}`}>{fieldLabel}</label>
          <textarea id={`role-${role.id}-${field}`} rows={Math.max(1, Math.min(6, form.requirements[field].split('\n').length))} value={form.requirements[field]} readOnly={locked}
            placeholder={(multiple ? 'One per line · ' : '') + (NOTE_PLACEHOLDER[field] ?? 'Not provided')} dir="auto"
            onChange={event => { const value = event.target.value; setForm(current => ({ ...current, requirements: { ...current.requirements, [field]: value } })); setSaved(false); }} />
        </div>)}
        {presentationShown && <PresentationNoteField record={role} path={`/api/v1/roles/${encodeURIComponent(role.id)}`} label="Presentation note" compact autoFocus={!role.presentation_note && added.includes(PRESENTATION_NOTE)}
          canWrite={canWrite && !archiving && !dirty && !saving} onSaved={onSaved} />}
      </div>
      {!locked && (missingNotes.length > 0 || (hasNoteField && !presentationShown)) && <ActionMenu label="Add a note" align="start" triggerClassName="re-add-note" trigger={<><Icon name="plus" />Add a note</>} items={[
        ...missingNotes.map(([field, fieldLabel]) => ({ label: fieldLabel, onSelect: () => { setAdded(current => [...current, field]); focusNote.current = field; } })),
        ...(hasNoteField && !presentationShown ? [{ kind: 'separator' as const }, { label: 'Presentation note', description: 'Highlighted on the role’s last page', onSelect: () => setAdded(current => [...current, PRESENTATION_NOTE]) }] : []),
      ]} />}
    </section>

    {answered.length > 0 && <div className="re-answered"><span className="small muted">Answered</span>{answered.map(({ entry, position }) => <label key={`${entry.field_path}/${entry.reason}/${position}`} className="re-answered-item">
      <input type="checkbox" checked disabled={locked} onChange={event => resolve(position, event.target.checked)} /><span>Clarified: {entry.reason}</span></label>)}</div>}

    {archiveReview && <CastingRetirementReview key={`${role.id}:${role.row_version}`} workspaceId={role.workspace_id} scope={{ kind: 'role', id: role.id, row_version: role.row_version }}
      scopeLabel={`the role ${label}, its active slots and all their casting assignments`} confirmLabel="Confirm archive" cancelLabel="Keep role"
      request={{ path: `/api/v1/roles/${encodeURIComponent(role.id)}/archive`, body: { row_version: role.row_version, reason: null } }} onSaved={archiveSaved} onCancel={cancelArchive} />}
    <RoleSlots role={role} canWrite={canWrite && !dirty && !saving && !archiving} onRoleSaved={onSaved} onWorkspaceChanged={onWorkspaceChanged} onDirtyChange={onDirtyChange} onRetired={onRetired} />
    {error && <><ErrorNotice message={error} /><div className="button-row"><button className="button button-small" disabled={saving || archiving || !dirty} onClick={save}>Retry saving</button><button className="button button-small button-quiet" onClick={onReload}>Reload saved requirements</button></div></>}
    <footer className="re-foot">
      <span className="save-state re-save" data-state={state} role="status" aria-live="polite">{saving ? 'Saving…' : error ? 'Could not save' : dirty ? 'Saving soon…' : saved ? 'Saved' : 'Up to date'}</span>
      {footer}
    </footer>
  </article>;
}

const QUICK_COUNTS = [1, 2, 3, 4];
/** "How many?" for a role whose brief gives no headcount. Same resize request as the slots count; the server marks the
 * headcount clarification answered. Lowering is never needed here: an unstated count is one provisional slot. */
function HeadcountQuestion({ role, disabled, reason, onSaved, onOther }: { role: Role; disabled: boolean; reason: string; onSaved: (role: Role) => void; onOther: () => void }) {
  const [busy, setBusy] = useState<number | null>(null); const [error, setError] = useState('');
  const intent = useRef<{ count: number; key: string } | null>(null);
  async function choose(count: number) {
    if (busy !== null) return;
    if (intent.current?.count !== count) intent.current = { count, key: crypto.randomUUID() };
    setBusy(count); setError('');
    try {
      const result = await api<Role>(`/api/v1/roles/${encodeURIComponent(role.id)}/slots/resize`, { method: 'POST', signal: AbortSignal.timeout(20_000),
        headers: { 'Idempotency-Key': intent.current.key }, body: JSON.stringify({ row_version: role.row_version, desired_count: count, retire_slot_ids: [] }) });
      if (result.data?.id !== role.id || result.data.headcount !== count) throw new Error('The saved count could not be confirmed. Choose it again to retry.');
      intent.current = null; onSaved(result.data);
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(null); }
  }
  return <div className="re-question re-question-count">
    <p><b>How many {role.name || 'people'}?</b> <span className="muted">{reason}</span></p>
    <div className="re-answers" role="group" aria-label={`Required people for ${role.name || 'this role'}`}>
      {QUICK_COUNTS.map(count => <button key={count} type="button" className="re-count-pick" disabled={disabled || busy !== null} aria-label={`${count} ${count === 1 ? 'person' : 'people'}`} onClick={() => void choose(count)}>{busy === count ? '…' : count}</button>)}
      <button type="button" className="button button-small button-quiet" disabled={disabled || busy !== null} onClick={onOther}>Another number</button>
    </div>
    {disabled && !busy && <p className="small muted">Saving the role’s other changes first…</p>}
    {error && <p className="small" role="alert">{error}</p>}
  </div>;
}

/** How many Cast Library people the saved requirements hide (updates after each autosave). */
function RoleFitCount({ role, pending }: { role: Role; pending: boolean }) {
  const filters = JSON.stringify(role.cast_filters ?? {}); const key = `${role.id}:${role.row_version}:${filters}`;
  const [read, setRead] = useState<{ key: string; hidden: number | null }>({ key: '', hidden: null });
  useEffect(() => {
    if (filters === '{}') return;
    const controller = new AbortController();
    const params = new URLSearchParams({ workspace_id: role.workspace_id, role_id: role.id, limit: '1' });
    api<unknown[]>(`/api/v1/candidates?${params}`, { signal: controller.signal })
      .then(result => setRead({ key, hidden: (result as unknown as { role_filter?: { hidden_count: number | null } }).role_filter?.hidden_count ?? null }))
      .catch(() => setRead({ key, hidden: null }));
    return () => controller.abort();
  }, [role.id, role.workspace_id, key, filters]);
  if (filters === '{}') return null;
  const hidden = read.key === key ? read.hidden : null;
  return <p className="rcf-fit small" role="status" aria-live="polite">{pending ? 'Saving… the cast list updates when saved.' : hidden === null ? ' ' : hidden === 0 ? 'Everyone in the Cast Library fits.' : `${hidden} ${hidden === 1 ? 'person' : 'people'} in the Cast Library ${hidden === 1 ? "doesn't" : "don't"} fit and ${hidden === 1 ? 'is' : 'are'} hidden when adding cast.`}</p>;
}
