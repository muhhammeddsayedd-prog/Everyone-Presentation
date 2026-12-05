'use client';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { PROFILE_FIELDS, PROFILE_GROUPS, PROFILE_SIZE_SYSTEMS, PROFILE_SOURCES, cmToFeetInches, feetInchesToCm, formatProfileValue, kgToPounds, poundsToKg, profileField, validateProfileValue,
  type CandidateProfile as Profile, type ProfileChange, type ProfileEntry, type ProfileFieldDefinition, type ProfileFieldState, type ProfileListItem, type ProfileValue, type SizeValue } from '../../../../packages/domain/src/profile';
import { api, errorMessage, mutation } from '../api';
import { ErrorNotice } from '../Feedback';
import { Icon } from '../Icon';
import { InfoTip } from '../ui/InfoTip';

/** Structured candidate profile (m26): every field with its unit or size system, where the value came from, and staff
 * editing one section at a time. Staff entries win; "Not provided" hides other sources; reverting shows them again.
 * Only height ever reaches slides; everything else here is internal. */
const s = <T extends Record<string, CSSProperties>>(value: T) => value;
const styles = s({
  panel: { display: 'grid', gap: 'var(--space-5)' },
  groups: { display: 'grid', gap: 'var(--space-4)', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,340px),1fr))', alignItems: 'start' },
  group: { border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: 'var(--space-5)', background: 'var(--color-surface-1)', display: 'grid', gap: 'var(--space-3)', minWidth: 0 },
  groupHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2)' },
  title: { margin: 0, fontSize: 'var(--text-body)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' },
  rows: { margin: 0, display: 'grid', gap: 'var(--space-3)' },
  row: { display: 'grid', gap: 'var(--space-1)', minWidth: 0 },
  label: { color: 'var(--color-text-secondary)', fontSize: 'var(--text-small)' },
  value: { margin: 0, fontWeight: 600, overflowWrap: 'anywhere', textAlign: 'left', unicodeBidi: 'plaintext' },
  source: { margin: 0, fontSize: 'var(--text-small)', color: 'var(--color-text-secondary)', overflowWrap: 'anywhere', textAlign: 'left', unicodeBidi: 'plaintext' },
  missing: { margin: 0, fontSize: 'var(--text-small)', color: 'var(--color-text-secondary)' },
  form: { display: 'grid', gap: 'var(--space-4)' },
  editRow: { display: 'grid', gap: 'var(--space-2)', paddingTop: 'var(--space-3)', borderTop: '1px solid var(--color-border)', minWidth: 0 },
  inline: { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', alignItems: 'center' },
  narrow: { width: '9ch' }, unit: { color: 'var(--color-text-secondary)' },
  checks: { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2) var(--space-4)', margin: 0, padding: 0, border: 0 },
  item: { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', alignItems: 'center' },
  error: { color: 'var(--color-danger)', fontSize: 'var(--text-small)', margin: 0 },
});
const SOURCE_LABEL = Object.fromEntries(PROFILE_SOURCES.map(source => [source.key, source.label])) as Record<ProfileEntry['source'], string>;
const today = () => new Date().toISOString().slice(0, 10);

export type Draft =
  | { mode: 'set'; input: InputState }
  | { mode: 'not_provided' }
  | { mode: 'clear' };
export interface InputState { text: string; feet: string; inches: string; unit: 'metric' | 'imperial'; list: string[]; system: string; items: Record<string, string>[]; asOf: string }

function sourceNote(entry: ProfileEntry): string {
  const parts: string[] = [SOURCE_LABEL[entry.source]];
  const evidence = entry.evidence;
  if (evidence?.kind === 'transcript') parts.push(`“${evidence.quote}”`);
  else if (evidence?.kind === 'frame') parts.push(`“${evidence.text}”`);
  else if (entry.raw && entry.source !== 'archive') parts.push(`as written: “${entry.raw}”`);
  if (entry.as_of) parts.push(`as of ${entry.as_of}`);
  return parts.join(' · ');
}
export function initialInput(field: ProfileFieldDefinition, value: ProfileValue | null | undefined, asOf: string | null): InputState {
  const state: InputState = { text: '', feet: '', inches: '', unit: 'metric', list: [], system: field.default_system ?? field.systems?.[0] ?? '', items: [{}], asOf: asOf ?? today() };
  if (value === null || value === undefined) return state;
  if (field.type === 'multi_enum') state.list = [...(value as string[])];
  else if (field.type === 'size') { state.system = (value as SizeValue).system; state.text = String((value as SizeValue).value); }
  else if (field.type === 'list') state.items = (value as ProfileListItem[]).map(item => Object.fromEntries(Object.entries(item).map(([key, part]) => [key, String(part)])));
  else if (field.type === 'boolean3') state.text = value ? 'yes' : 'no';
  else state.text = String(value);
  if (field.unit === 'cm' && typeof value === 'number') { const { feet, inches } = cmToFeetInches(value); state.feet = String(feet); state.inches = String(inches); }
  return state;
}
/** Turns the form state into a value in the field unit (and the original wording when it was converted). */
function readInput(field: ProfileFieldDefinition, input: InputState): { value: unknown; raw?: string; as_of?: string } {
  const number = (text: string) => text.trim() === '' ? Number.NaN : Number(text.replace(',', '.'));
  switch (field.type) {
    case 'number':
      if (field.unit === 'cm' && input.unit === 'imperial') return { value: feetInchesToCm(number(input.feet), number(input.inches || '0')), raw: `${input.feet}'${input.inches || 0}"` };
      if (field.unit === 'kg' && input.unit === 'imperial') return { value: poundsToKg(number(input.text)), raw: `${input.text} lb` };
      return { value: number(input.text), ...(field.as_of_required ? { as_of: input.asOf } : {}) };
    case 'boolean3': return { value: input.text === 'yes' ? true : input.text === 'no' ? false : null };
    case 'multi_enum': return { value: input.list };
    case 'size': { const system = PROFILE_SIZE_SYSTEMS[input.system]; return { value: { system: input.system, value: system?.kind === 'number' ? number(input.text) : input.text.trim().toUpperCase() } }; }
    case 'list': return { value: input.items.filter(item => Object.values(item).some(part => part.trim())).map(item => Object.fromEntries(field.item!.flatMap(part => {
      const text = (item[part.key] ?? '').trim(); if (!text) return [];
      return [[part.key, part.type === 'number' ? number(text) : text]];
    }))) };
    default: return { value: input.text.replace(/\s+/gu, ' ').trim() };
  }
}

/** Drafts → validated profile changes (an emptied value becomes "Not provided"); per-field errors are returned, not thrown. */
export function profileChanges(drafts: Record<string, Draft>): { changes: ProfileChange[]; errors: Record<string, string> } {
  const changes: ProfileChange[] = []; const errors: Record<string, string> = {};
  for (const [key, draft] of Object.entries(drafts)) {
    if (draft.mode !== 'set') { changes.push({ key, action: draft.mode }); continue; }
    const field = profileField(key)!; const read = readInput(field, draft.input);
    if (read.value === null || Array.isArray(read.value) && !read.value.length || read.value === '') { changes.push({ key, action: 'not_provided' }); continue; }
    try { changes.push({ key, action: 'set', value: validateProfileValue(key, read.value), ...(read.raw ? { raw: read.raw } : {}), ...(read.as_of ? { as_of: read.as_of } : {}) }); }
    catch (cause) { errors[key] = errorMessage(cause); }
  }
  return { changes, errors };
}

export function CandidateProfile({ candidateId, canWrite, onDirtyChange }: { candidateId: string; canWrite: boolean; onDirtyChange?: (dirty: boolean) => void }) {
  const [profile, setProfile] = useState<Profile | null>(null); const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [editing, setEditing] = useState<string | null>(null); const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false);
  const intent = useRef<{ body: string; init: RequestInit } | null>(null); const headingId = useId();
  const path = `/api/v1/candidates/${encodeURIComponent(candidateId)}/profile`;
  const load = useCallback(async () => {
    try { setProfile((await api<Profile>(path)).data); setError(''); } catch (cause) { setError(errorMessage(cause)); }
  }, [path]);
  useEffect(() => { let current = true;
    api<Profile>(path).then(result => { if (current) { setProfile(result.data); setError(''); } }).catch(cause => { if (current) setError(errorMessage(cause)); });
    return () => { current = false; }; }, [path]);
  const dirty = Object.keys(drafts).length > 0 || busy;
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false); }, [dirty, onDirtyChange]);
  const byKey = useMemo(() => new Map(profile?.fields.map(field => [field.key, field]) ?? []), [profile]);

  function startEditing(group: string) { setEditing(group); setDrafts({}); setFieldErrors({}); setMessage(''); }
  function discard() { setEditing(null); setDrafts({}); setFieldErrors({}); }
  function setDraft(key: string, draft: Draft | null) {
    setDrafts(current => { const next = { ...current }; if (draft) next[key] = draft; else delete next[key]; return next; });
    setFieldErrors(current => { const next = { ...current }; delete next[key]; return next; });
  }
  async function save() {
    if (!profile) return;
    const { changes, errors } = profileChanges(drafts);
    setFieldErrors(errors); if (Object.keys(errors).length) return;
    if (!changes.length) { discard(); return; }
    const body = { row_version: profile.row_version, changes }; const serialized = JSON.stringify(body);
    if (intent.current?.body !== serialized) intent.current = { body: serialized, init: mutation('PATCH', body) };
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await api<Profile>(path, intent.current.init); intent.current = null;
      setProfile(result.data); setEditing(null); setDrafts({}); setMessage('Profile saved.');
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }

  return <section className="editor-section" style={styles.panel} aria-labelledby={headingId}>
    <div className="section-heading"><span className="section-icon" aria-hidden="true"><Icon name="people" /></span><div><div className="title-with-tip"><h2><span id={headingId}>Profile</span></h2><InfoTip size="small" label="About the profile" body="Measurements in cm and kg, clothing sizes, appearance, languages, skills and experience. Each value shows where it came from. Only height is ever shown on slides; everything else stays internal." /></div></div></div>
    {error && <ErrorNotice message={error} retry={() => void load()} />}
    {message && <div className="notice" role="status"><p>{message}</p></div>}
    {!profile && !error && <p className="muted">Loading profile…</p>}
    {profile && <div style={styles.groups}>{PROFILE_GROUPS.map(group => {
      const fields = PROFILE_FIELDS.filter(field => field.group === group.key);
      const isEditing = editing === group.key;
      return <section key={group.key} style={styles.group} aria-label={group.label} data-profile-group={group.key}>
        <div style={styles.groupHead}>
          <div className="title-with-tip"><h3 style={styles.title}>{group.label}{group.internal_note && <span className="badge badge-outline"><Icon name="lock" />Internal</span>}</h3>
            {group.internal_note && <InfoTip size="small" label={`About ${group.label}`} body={group.internal_note} />}</div>
          {canWrite && !isEditing && <button type="button" className="button button-small" disabled={busy || editing !== null} onClick={() => startEditing(group.key)}><Icon name="edit" />Edit</button>}
        </div>
        {isEditing
          ? <form style={styles.form} onSubmit={event => { event.preventDefault(); void save(); }} aria-label={`Edit ${group.label}`}>
              {fields.map(field => <FieldEditor key={field.key} field={field} state={byKey.get(field.key)} draft={drafts[field.key]} error={fieldErrors[field.key]} onDraft={draft => setDraft(field.key, draft)} />)}
              <div className="button-row"><button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
                <button type="button" className="button" disabled={busy} onClick={discard}>Discard changes</button></div>
            </form>
          : <GroupView fields={fields} byKey={byKey} />}
      </section>;
    })}</div>}
  </section>;
}

function GroupView({ fields, byKey }: { fields: ProfileFieldDefinition[]; byKey: Map<string, ProfileFieldState> }) {
  const provided = fields.filter(field => byKey.get(field.key)?.effective);
  const missing = fields.filter(field => !byKey.get(field.key)?.effective);
  return <>
    {provided.length > 0 && <dl style={styles.rows}>{provided.map(field => {
      const effective = byKey.get(field.key)!.effective!;
      return <div key={field.key} style={styles.row} data-profile-field={field.key}>
        <dt style={styles.label}>{field.label}{field.visibility === 'client' && <span className="badge badge-info" style={{ marginInlineStart: 'var(--space-2)' }}>Shown on slides</span>}</dt>
        <dd style={styles.value} dir="auto">{formatProfileValue(field.key, effective.value)}</dd>
        <dd style={styles.source} dir="auto">{sourceNote(effective)}</dd>
      </div>;
    })}</dl>}
    {missing.length > 0 && <p style={styles.missing}><span className="badge">Not provided</span> {missing.map(field => field.label).join(' · ')}</p>}
  </>;
}

function FieldEditor({ field, state, draft, error, onDraft }: { field: ProfileFieldDefinition; state: ProfileFieldState | undefined; draft: Draft | undefined; error?: string; onDraft: (draft: Draft | null) => void }) {
  const id = useId(); const effective = state?.effective ?? null; const staff = state?.entries.find(entry => entry.source === 'staff');
  const input = draft?.mode === 'set' ? draft.input : initialInput(field, effective?.value, effective?.as_of ?? null);
  const update = (patch: Partial<InputState>) => onDraft({ mode: 'set', input: { ...input, ...patch } });
  const fallback = state?.entries.filter(entry => entry.source !== 'staff')[0];
  const current = draft?.mode === 'not_provided' ? 'Will be marked Not provided.' : draft?.mode === 'clear' ? `Will show ${fallback ? `${formatProfileValue(field.key, fallback.value)} (${SOURCE_LABEL[fallback.source]})` : 'Not provided'}.` : null;
  return <div style={styles.editRow} data-profile-editor={field.key}>
    <label htmlFor={id} style={styles.label}>{field.label}{field.unit ? ` (${field.unit === 'years' ? 'years' : field.unit})` : ''}</label>
    {current ? <p style={styles.source}>{current}</p> : <Control id={id} field={field} input={input} update={update} />}
    {effective && !draft && <p style={styles.source}>{sourceNote(effective)}</p>}
    <div style={styles.inline}>
      {draft && <button type="button" className="button button-small" onClick={() => onDraft(null)}>Undo</button>}
      {draft?.mode !== 'not_provided' && <button type="button" className="button button-small" onClick={() => onDraft({ mode: 'not_provided' })}>Not provided</button>}
      {staff && draft?.mode !== 'clear' && <button type="button" className="button button-small" onClick={() => onDraft({ mode: 'clear' })}>{fallback ? `Use ${SOURCE_LABEL[fallback.source].toLowerCase()}` : 'Remove staff entry'}</button>}
    </div>
    {error && <p style={styles.error} role="alert">{error}</p>}
  </div>;
}

export function Control({ id, field, input, update }: { id: string; field: ProfileFieldDefinition; input: InputState; update: (patch: Partial<InputState>) => void }) {
  const options = field.values ?? [];
  switch (field.type) {
    case 'number':
      if (field.unit === 'cm' && field.key !== 'abaya_length_cm') return <div style={styles.inline}>
        {input.unit === 'metric'
          ? <><input id={id} inputMode="decimal" style={styles.narrow} value={input.text} onChange={event => update({ text: event.target.value })} /><span style={styles.unit}>cm</span></>
          : <><input id={id} inputMode="numeric" aria-label={`${field.label} feet`} style={styles.narrow} value={input.feet} onChange={event => update({ feet: event.target.value })} /><span style={styles.unit}>ft</span>
              <input inputMode="numeric" aria-label={`${field.label} inches`} style={styles.narrow} value={input.inches} onChange={event => update({ inches: event.target.value })} /><span style={styles.unit}>in</span></>}
        <button type="button" className="button button-small" onClick={() => update({ unit: input.unit === 'metric' ? 'imperial' : 'metric' })}>{input.unit === 'metric' ? 'Enter in ft/in' : 'Enter in cm'}</button>
      </div>;
      if (field.unit === 'kg') return <div style={styles.inline}>
        <input id={id} inputMode="decimal" style={styles.narrow} value={input.text} onChange={event => update({ text: event.target.value })} /><span style={styles.unit}>{input.unit === 'metric' ? 'kg' : 'lb'}</span>
        <button type="button" className="button button-small" onClick={() => {
          const value = Number(input.text.replace(',', '.'));
          const converted = Number.isFinite(value) && input.text.trim() ? String(input.unit === 'metric' ? kgToPounds(value) : poundsToKg(value)) : input.text;
          update({ unit: input.unit === 'metric' ? 'imperial' : 'metric', text: converted });
        }}>{input.unit === 'metric' ? 'Enter in lb' : 'Enter in kg'}</button>
      </div>;
      return <div style={styles.inline}><input id={id} inputMode="decimal" style={styles.narrow} value={input.text} onChange={event => update({ text: event.target.value })} />
        {field.unit && <span style={styles.unit}>{field.unit}</span>}
        {field.as_of_required && <label style={styles.inline}><span style={styles.unit}>as of</span><input type="date" value={input.asOf} max={today()} onChange={event => update({ asOf: event.target.value })} /></label>}</div>;
    case 'date': return <input id={id} type="date" max={today()} value={input.text} onChange={event => update({ text: event.target.value })} />;
    case 'boolean3': return <select id={id} value={input.text} onChange={event => update({ text: event.target.value })}><option value="">Not said</option><option value="yes">Yes</option><option value="no">No</option></select>;
    case 'enum': return <select id={id} value={input.text} onChange={event => update({ text: event.target.value })}><option value="">Not provided</option>{options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}</select>;
    case 'multi_enum': return <fieldset id={id} style={styles.checks} aria-label={field.label}>{options.map(option => <label key={option.key} style={styles.item}>
      <input type="checkbox" checked={input.list.includes(option.key)} onChange={event => update({ list: event.target.checked ? options.map(item => item.key).filter(key => key === option.key || input.list.includes(key)) : input.list.filter(key => key !== option.key) })} />{option.label}</label>)}</fieldset>;
    case 'size': {
      const system = PROFILE_SIZE_SYSTEMS[input.system];
      return <div style={styles.inline}>
        <select aria-label={`${field.label} size system`} value={input.system} onChange={event => update({ system: event.target.value, text: '' })}>{field.systems!.map(key => <option key={key} value={key}>{PROFILE_SIZE_SYSTEMS[key].label}</option>)}</select>
        {system?.kind === 'list'
          ? <select id={id} value={input.text} onChange={event => update({ text: event.target.value })}><option value="">Choose</option>{system.values!.map(value => <option key={value} value={value}>{value}</option>)}</select>
          : <input id={id} style={styles.narrow} inputMode={system?.kind === 'number' ? 'decimal' : 'text'} placeholder={system?.example ?? ''} value={input.text} onChange={event => update({ text: event.target.value })} />}
      </div>;
    }
    case 'list': return <div style={{ display: 'grid', gap: 'var(--space-2)' }} id={id}>
      {input.items.map((item, index) => <div key={index} style={styles.item}>
        {field.item!.map(part => part.type === 'enum'
          ? <select key={part.key} aria-label={`${field.label} ${index + 1} ${part.key}`} value={item[part.key] ?? ''} onChange={event => update({ items: input.items.map((row, at) => at === index ? { ...row, [part.key]: event.target.value } : row) })}>
              <option value="">{part.key}</option>{part.values!.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}</select>
          : <input key={part.key} aria-label={`${field.label} ${index + 1} ${part.key}`} placeholder={part.key} style={part.type === 'number' ? styles.narrow : undefined} inputMode={part.type === 'number' ? 'numeric' : 'text'}
              value={item[part.key] ?? ''} onChange={event => update({ items: input.items.map((row, at) => at === index ? { ...row, [part.key]: event.target.value } : row) })} />)}
        <button type="button" className="icon-button icon-button-small" aria-label={`Remove ${field.label} ${index + 1}`} onClick={() => update({ items: input.items.length > 1 ? input.items.filter((_, at) => at !== index) : [{}] })}><Icon name="close" /></button>
      </div>)}
      <div><button type="button" className="button button-small" onClick={() => update({ items: [...input.items, {}] })}><Icon name="plus" />Add</button></div>
    </div>;
    default: return <input id={id} dir="auto" value={input.text} maxLength={field.max_length ?? 500} onChange={event => update({ text: event.target.value })} />;
  }
}
