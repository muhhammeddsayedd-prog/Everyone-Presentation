'use client';

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { LibraryCandidate, Role, SpecsClarification } from '@eps/domain';
import { api, errorMessage, mutation } from './api';
import { ErrorNotice } from './Feedback';
import { rebaseRoleForm, roleForm, roleNoteFields, rolePatch, type RoleForm } from './specs-form';
import { RoleCastFilters } from './RoleCastFilters';
import { hasRoleCastFilters } from '../../../packages/domain/src/role-cast-filters';
import { HeadcountControl, HeadcountPrompt, RoleSlotsPanel, useRoleSlots } from './RoleSlots';
import { CastingRetirementReview } from './CastingRetirementReview';
import { CandidatePortrait } from './CandidatePortrait';
import { Icon } from './Icon';
import { ActionMenu } from './ui/Menu';
import { InfoTip } from './ui/InfoTip';
import { SegmentIndicator } from './motion/SegmentIndicator';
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

type TabKey = 'fits' | 'notes' | 'slots';
const TABS: { key: TabKey; label: string }[] = [{ key: 'fits', label: 'Who fits' }, { key: 'notes', label: 'On the slides' }, { key: 'slots', label: 'Slots' }];
const TAB_STORAGE = 'eps.role-sheet.tab.v1';
/** The last tab used in this browser tab (session only): roles open where the person was working. */
function storedTab(): TabKey {
  try { const value = window.sessionStorage.getItem(TAB_STORAGE); return value === 'notes' || value === 'slots' ? value : 'fits'; } catch { return 'fits'; }
}
function storeTab(tab: TabKey) { try { window.sessionStorage.setItem(TAB_STORAGE, tab); } catch { /* the choice stays for this editor only */ } }

type Props = {
  role: Role; index?: number; canWrite: boolean; onSaved: (role: Role) => void; onArchived: (id: string) => void;
  onWorkspaceChanged: () => void; onDirtyChange: (id: string, dirty: boolean) => void; onReload: () => void;
  onRetired?: (resourceId: string, label: string) => void;
  /** Extra controls beside the save state (the start step's "Next role"). */
  footer?: ReactNode;
};

/**
 * One role as a brief card with tabs (c15, owner 2026-12-10: "Brief card + tabs"). The card says what the role is:
 * its name, classification, how many people (one count control, with one-tap answers when the brief gives none) and
 * how many people fit, with their faces. Below it three tabs: Who fits (the cast filters), On the slides (the notes
 * printed as written) and Slots. The role saves itself (800 ms after a change), so there is one save state.
 */
export function RoleEditor(props: Props) {
  return <RoleCard key={`${props.role.workspace_id}:${props.role.id}`} {...props} />;
}

function RoleCard({ role, index, canWrite, onSaved, onArchived, onWorkspaceChanged, onDirtyChange, onReload, onRetired, footer }: Props) {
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
  const [tab, setTabState] = useState<TabKey>(storedTab);
  const menuAnchor = useRef<HTMLDivElement>(null); const archiveCancelFocus = useRef(false);
  const tabsId = useId();
  const intent = useRef<{ key: string; input: string } | null>(null);
  // Notes once shown stay shown (emptying one while typing must not make it vanish).
  const [added, setAdded] = useState<string[]>(() => roleNoteFields.filter(([field]) => form.requirements[field].trim()).map(([field]) => field)); const focusNote = useRef<string | null>(null);
  const dirty = JSON.stringify(rolePatch(form, role.row_version)) !== JSON.stringify(rolePatch(roleForm(role), role.row_version));
  const slots = useRoleSlots({ role, canWrite: canWrite && !dirty && !saving && !archiving, onRoleSaved: onSaved, onWorkspaceChanged, onDirtyChange, onRetired });
  useEffect(() => {
    onDirtyChange(role.id, dirty || saving || archiving);
    return () => onDirtyChange(role.id, false);
  }, [role.id, dirty, saving, archiving, onDirtyChange]);
  // The Slots tab reads the role's slots the first time it is on show.
  const { ensureLoaded } = slots;
  useEffect(() => { if (tab === 'slots') ensureLoaded(); }, [tab, ensureLoaded]);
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
  function setTab(next: TabKey, focus = false) {
    setTabState(next); storeTab(next);
    if (focus) document.getElementById(`${tabsId}-${next}`)?.focus();
  }
  function openSlots() {
    setTab('slots');
    requestAnimationFrame(() => {
      const panel = document.getElementById(`${tabsId}-slots-panel`); if (!panel) return;
      panel.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      (panel.querySelector<HTMLElement>('.rs-reduce input, .rs-label') ?? document.getElementById(`${tabsId}-slots`))?.focus({ preventScroll: true });
    });
  }
  function tabKeys(event: KeyboardEvent<HTMLButtonElement>) {
    const at = TABS.findIndex(item => item.key === tab);
    const next = event.key === 'ArrowRight' ? (at + 1) % TABS.length : event.key === 'ArrowLeft' ? (at + TABS.length - 1) % TABS.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault(); setTab(TABS[next].key, true);
  }
  const label = role.name || 'Unnamed role';
  const locked = !canWrite || archiving;
  const questions = form.clarifications.map((entry, position) => ({ entry, position }));
  const unstated = role.headcount === null;
  const open = questions.filter(item => !item.entry.resolved && !(item.entry.field_path === 'headcount' && unstated));
  const countQuestion = questions.find(item => !item.entry.resolved && item.entry.field_path === 'headcount');
  const answered = questions.filter(item => item.entry.resolved);
  // Notes on show: what the brief or a person wrote, plus any added here (kept while this editor is open).
  const notesShown = useMemo(() => roleNoteFields.filter(([field]) => form.requirements[field].trim() || added.includes(field)), [form.requirements, added]);
  const hasNoteField = Object.hasOwn(role, 'presentation_note');
  const presentationShown = hasNoteField && (Boolean(role.presentation_note?.trim()) || added.includes(PRESENTATION_NOTE));
  const missingNotes = roleNoteFields.filter(([field]) => !notesShown.some(([shown]) => shown === field));
  const state = error ? 'error' : saving || dirty ? 'pending' : saved ? 'saved' : undefined;
  const counts: Record<TabKey, number> = { fits: Object.keys(form.cast_filters).length, notes: notesShown.length + (presentationShown ? 1 : 0), slots: role.headcount ?? 1 };
  return <article className="role-editor re" aria-label={`${label} requirements`} data-draft-focus={`role:${role.id}`}>
    <header className="re-hero">
      <div className="re-hero-top">
        {index !== undefined && <span className="re-index" aria-hidden="true">{String(index).padStart(2, '0')}</span>}
        <h3 className="sr-only">{label}</h3>
        <div className="re-name-wrap" data-draft-field="role_name"><label className="sr-only" htmlFor={`role-${role.id}-name`}>Role name</label>
          <input id={`role-${role.id}-name`} className="re-name" value={form.name} readOnly={locked} placeholder="Name this role" dir="auto" autoComplete="off" onChange={event => change({ name: event.target.value })} />
          {!locked && <Icon name="edit" />}</div>
        {canWrite && <div className="re-menu" ref={menuAnchor}><ActionMenu label={`${label} actions`} triggerClassName="icon-button icon-button-small" trigger={<Icon name="more" />} items={[
          { label: 'Individual slots', onSelect: openSlots },
          { kind: 'separator' },
          { label: 'Remove role', danger: true, disabled: saving || dirty || archiveReview, onSelect: () => setArchiveReview(true) },
        ]} /></div>}
      </div>
      <div className="re-meta">
        <span className="re-class" data-draft-field="role_category"><label className="sr-only" htmlFor={`role-${role.id}-category`}>Classification</label>
          <input id={`role-${role.id}-category`} value={form.category} readOnly={locked} placeholder="Add classification" dir="auto" autoComplete="off" size={Math.max(form.category ? 4 : 17, form.category.length + 1)} onChange={event => change({ category: event.target.value })} /></span>
        {unstated && !slots.manual
          ? <span className="re-unstated"><Icon name="people" />Not stated</span>
          : <HeadcountControl model={slots} onChooseSlots={openSlots} />}
        <RoleFit role={role} pending={dirty || saving} onOpen={() => setTab('fits')} />
      </div>
      {unstated && !slots.manual && <HeadcountPrompt model={slots} label={label} reason={countQuestion?.entry.reason} />}
      {slots.countError && <p className="re-count-error" role="alert"><span>The count could not be saved. {slots.countError}</span>
        <button type="button" className="link-button" disabled={slots.busy && slots.countState !== 'failed'} onClick={slots.retry}>Retry</button></p>}
      {open.map(({ entry, position }) => <div className="re-prompt re-question" key={`${entry.field_path}/${entry.reason}/${position}`}>
        <span className="re-prompt-dot" aria-hidden="true" />
        <div className="re-question-text"><p dir="auto">{entry.reason}</p>
          {entry.source?.quote && <blockquote dir="auto">“{entry.source.quote}”{entry.source.page !== null && entry.source.page !== undefined && <span className="small muted"> · page {entry.source.page}</span>}</blockquote>}</div>
        <button type="button" className="re-answer" disabled={locked} onClick={() => resolve(position, true)}><Icon name="check" />Mark answered</button>
      </div>)}
    </header>

    <div className="re-tabs segmented" role="tablist" aria-label={`${label} details`}>
      <SegmentIndicator />
      {TABS.map(item => <button key={item.key} type="button" role="tab" id={`${tabsId}-${item.key}`} aria-selected={tab === item.key} aria-controls={`${tabsId}-${item.key}-panel`}
        tabIndex={tab === item.key ? 0 : -1} onClick={() => setTab(item.key)} onKeyDown={tabKeys}
        data-provisional={item.key === 'slots' && unstated || undefined}>
        <span className="re-tab-label">{item.label}</span>{counts[item.key] > 0 && <span className="re-tab-count">{counts[item.key]}</span>}
      </button>)}
    </div>

    <div className="re-panel" role="tabpanel" id={`${tabsId}-fits-panel`} aria-labelledby={`${tabsId}-fits`} hidden={tab !== 'fits'}>
      <RoleCastFilters value={form.cast_filters} disabled={locked} onChange={cast_filters => change({ cast_filters })} brief={brief} />
    </div>

    <div className="re-panel" role="tabpanel" id={`${tabsId}-notes-panel`} aria-labelledby={`${tabsId}-notes`} hidden={tab !== 'notes'}>
      <section className="re-notes" aria-label="On the slides">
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
        <div className="re-panel-actions">
          {!locked && (missingNotes.length > 0 || (hasNoteField && !presentationShown)) && <ActionMenu label="Add a note" align="start" triggerClassName="re-add" trigger={<><Icon name="plus" />Add a note</>} items={[
            ...missingNotes.map(([field, fieldLabel]) => ({ label: fieldLabel, onSelect: () => { setAdded(current => [...current, field]); focusNote.current = field; } })),
            ...(hasNoteField && !presentationShown ? [{ kind: 'separator' as const }, { label: 'Presentation note', description: 'Highlighted on the role’s last page', onSelect: () => setAdded(current => [...current, PRESENTATION_NOTE]) }] : []),
          ]} />}
          <InfoTip size="small" label="About notes on the slides" title="Printed as written" body="Notes print on the role’s slides exactly as written. They never decide who fits: that is the Who fits tab." className="re-tip" />
        </div>
      </section>
    </div>

    <div className="re-panel" role="tabpanel" id={`${tabsId}-slots-panel`} aria-labelledby={`${tabsId}-slots`} hidden={tab !== 'slots'}>
      <RoleSlotsPanel model={slots} />
    </div>

    {answered.length > 0 && <div className="re-answered"><span className="small muted">Answered</span>{answered.map(({ entry, position }) => <label key={`${entry.field_path}/${entry.reason}/${position}`} className="re-answered-item">
      <input type="checkbox" checked disabled={locked} onChange={event => resolve(position, event.target.checked)} /><span>Clarified: {entry.reason}</span></label>)}</div>}

    {archiveReview && <CastingRetirementReview key={`${role.id}:${role.row_version}`} workspaceId={role.workspace_id} scope={{ kind: 'role', id: role.id, row_version: role.row_version }}
      scopeLabel={`the role ${label}, its active slots and all their casting assignments`} confirmLabel="Confirm archive" cancelLabel="Keep role"
      request={{ path: `/api/v1/roles/${encodeURIComponent(role.id)}/archive`, body: { row_version: role.row_version, reason: null } }} onSaved={archiveSaved} onCancel={cancelArchive} />}
    {error && <><ErrorNotice message={error} /><div className="button-row"><button className="button button-small" disabled={saving || archiving || !dirty} onClick={save}>Retry saving</button><button className="button button-small button-quiet" onClick={onReload}>Reload saved requirements</button></div></>}
    <footer className="re-foot">
      <span className="save-state re-save" data-state={state} role="status" aria-live="polite">{saving ? 'Saving…' : error ? 'Could not save' : dirty ? 'Saving soon…' : saved ? 'Saved' : 'Up to date'}</span>
      {footer}
    </footer>
  </article>;
}

interface FitRead { key: string; people: LibraryCandidate[]; more: boolean; hidden: number | null; failed: boolean }
const FIT_PAGE = 25;
/** How many Cast Library people fit the saved requirements, with up to five of their faces (updates after each
 * autosave). The pictures come from the search rows themselves, so the faces cost no extra reads. */
function RoleFit({ role, pending, onOpen }: { role: Role; pending: boolean; onOpen: () => void }) {
  const filters = JSON.stringify(role.cast_filters ?? {}); const key = `${role.id}:${role.row_version}:${filters}`;
  const [read, setRead] = useState<FitRead>({ key: '', people: [], more: false, hidden: null, failed: false });
  useEffect(() => {
    if (filters === '{}') return;
    const controller = new AbortController();
    const params = new URLSearchParams({ workspace_id: role.workspace_id, role_id: role.id, limit: String(FIT_PAGE) });
    api<LibraryCandidate[]>(`/api/v1/candidates?${params}`, { signal: controller.signal })
      .then(result => {
        const extra = result as unknown as { role_filter?: { hidden_count: number | null }; page?: { next_cursor?: string | null } };
        setRead({ key, people: Array.isArray(result.data) ? result.data : [], more: Boolean(extra.page?.next_cursor), hidden: extra.role_filter?.hidden_count ?? null, failed: false });
      })
      .catch(() => { if (!controller.signal.aborted) setRead({ key, people: [], more: false, hidden: null, failed: true }); });
    return () => controller.abort();
  }, [role.id, role.workspace_id, key, filters]);
  if (filters === '{}') return <button type="button" className="re-fit" data-empty="" onClick={onOpen}><Icon name="check" />Everyone fits</button>;
  // While a change saves, the last count stays on show (dimmed) instead of blinking out.
  const current = read.key === key ? read : read.key.startsWith(`${role.id}:`) ? read : null;
  const settled = read.key === key && !pending;
  const count = current ? current.people.length : null;
  const text = current?.failed ? 'Fit unknown' : count === null ? 'Counting…' : count === 0 ? 'Nobody fits yet' : `${count}${current?.more ? '+' : ''} fit`;
  const hidden = current?.hidden ?? null;
  const detail = current?.failed ? 'The Cast Library could not be read.' : hidden === null ? '' : hidden === 0 ? 'Everyone in the Cast Library fits.'
    : `${hidden} ${hidden === 1 ? 'person' : 'people'} in the Cast Library ${hidden === 1 ? "doesn't" : "don't"} fit and ${hidden === 1 ? 'is' : 'are'} hidden when adding cast.`;
  const faces = current?.people.slice(0, 5) ?? [];
  return <button type="button" className="re-fit" data-pending={!settled || undefined} data-none={count === 0 || undefined} onClick={onOpen} title={detail || undefined}>
    {faces.length > 0 && <span className="re-faces" aria-hidden="true">{faces.map((person, at) => <span className="re-face" key={person.id} style={{ '--i': at } as CSSProperties}>
      <CandidatePortrait candidateId={person.id} name={person.facts.name} hint={{ photo: person.portrait_photo, frameAssetId: person.portrait_frame_asset_id }} /></span>)}</span>}
    <span className="re-fit-text">{text}</span>
    <span className="sr-only" role="status" aria-live="polite">{pending ? 'Saving… the cast list updates when saved.' : detail}</span>
  </button>;
}
