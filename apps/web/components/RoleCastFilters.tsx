'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { RoleRequirements } from '@eps/domain';
import { ROLE_CAST_FILTER_FIELDS, ROLE_CAST_FILTER_GROUPS, type RoleCastFilterField, type RoleCastFilterRange, type RoleCastFilters as Filters }
  from '../../../packages/domain/src/role-cast-filters';
import { api } from './api';
import { Icon } from './Icon';
import { InfoTip } from './ui/InfoTip';
import { briefSuggestions, unmatchedBrief } from './role-review/brief-suggestions';

type ValueKey = 'nationality' | 'lookalike' | 'languages' | 'accents';
interface FilterOptions { version: string; values: Record<ValueKey, { value: string; count: number }[]> }
let optionsRead: Promise<FilterOptions> | null = null;
/** Stored library values for the value filters; read once per page load. */
function readOptions() {
  optionsRead ??= api<FilterOptions>('/api/v1/cast-filter-options').then(result => result.data).catch(reason => { optionsRead = null; throw reason; });
  return optionsRead;
}
/** "saudi arabia" → "Saudi Arabia" (stored values are compared case-insensitively, shown in title case). */
export const titleCase = (value: string) => value.replace(/(^|[\s\-(/])(\p{L})/gu, (_, start: string, letter: string) => start + letter.toLocaleUpperCase());

/** Always on show: the two requirements nearly every role states. Everything else is added from the search. */
const ESSENTIALS = new Set(['gender', 'age']);

/**
 * Who fits a role: structured requirements only (owner decision 2026-12-02). Closed options are chips, stored library
 * values are chosen from a list, ages and heights are whole-number ranges, yes/no facts are checkboxes. No free text.
 * OR within a requirement, AND across requirements; a person whose profile does not give a filtered fact does not fit.
 *
 * Cycle 13 (owner 2026-12-06): only Gender, Age and the requirements in use are shown; the other 24 are one search away.
 * Clear brief wording is offered as one-tap suggestions, never applied on its own.
 */
export function RoleCastFilters({ value, onChange, disabled, brief }: {
  value: Filters; onChange: (next: Filters) => void; disabled: boolean;
  /** The brief's wording for this role, kept from when the editor opened (saving filters rewrites it). */
  brief?: Pick<RoleRequirements, 'age_range' | 'gender_requirement' | 'languages' | 'accents' | 'skills'> | null;
}) {
  const [options, setOptions] = useState<FilterOptions | null>(null); const [optionsError, setOptionsError] = useState(false);
  const [added, setAdded] = useState<string[]>([]); const [adding, setAdding] = useState(false); const [query, setQuery] = useState('');
  const addButton = useRef<HTMLButtonElement>(null); const search = useRef<HTMLInputElement>(null);
  const searchId = useId();
  useEffect(() => { let live = true; readOptions().then(read => { if (live) setOptions(read); }).catch(() => { if (live) setOptionsError(true); }); return () => { live = false; }; }, []);
  useEffect(() => { if (adding) search.current?.focus(); }, [adding]);
  const set = (key: string, next: string[] | RoleCastFilterRange | true | undefined) => {
    const copy = { ...value };
    if (next === undefined || Array.isArray(next) && !next.length || !Array.isArray(next) && next !== true && next.min === null && next.max === null) delete copy[key];
    else copy[key] = next;
    onChange(copy);
  };
  const suggestions = useMemo(() => briefSuggestions(brief ?? null, value, { languages: options?.values.languages, accents: options?.values.accents }), [brief, value, options]);
  const wording = useMemo(() => unmatchedBrief(brief ?? null, suggestions, value), [brief, suggestions, value]);
  const active = Object.keys(value).length;
  const shown = ROLE_CAST_FILTER_FIELDS.filter(field => ESSENTIALS.has(field.key) || value[field.key] !== undefined || added.includes(field.key));
  const hidden = ROLE_CAST_FILTER_FIELDS.filter(field => !shown.includes(field));
  const needle = query.trim().toLocaleLowerCase();
  const matches = hidden.filter(field => !needle || field.label.toLocaleLowerCase().includes(needle)
    || ROLE_CAST_FILTER_GROUPS.find(group => group.key === field.group)?.label.toLocaleLowerCase().includes(needle));
  function add(key: string) { setAdded(current => [...current, key]); setAdding(false); setQuery(''); }
  function remove(key: string) { setAdded(current => current.filter(item => item !== key)); set(key, undefined); addButton.current?.focus(); }
  const essentials = shown.filter(field => ESSENTIALS.has(field.key)); const extras = shown.filter(field => !ESSENTIALS.has(field.key));
  return <section className="rcf rcf-tab" data-disabled={disabled || undefined} aria-label="Who fits this role">
    {!disabled && suggestions.length > 0 && <div className="rcf-suggest" role="group" aria-label="Suggested from the brief">
      <span className="rcf-suggest-label"><Icon name="sparkle" />From the brief</span>
      {suggestions.map(item => <button key={item.key} type="button" className="rcf-suggest-chip" onClick={() => set(item.key, item.value)}
        aria-label={`Use ${item.label} ${item.text} from the brief`}><span><b>{item.label}</b> {item.text}</span><span className="rcf-suggest-use">Use</span></button>)}
      {suggestions.length > 1 && <button type="button" className="rcf-use-all" onClick={() => onChange(Object.assign({ ...value }, ...suggestions.map(item => ({ [item.key]: item.value }))))}>Use all</button>}
    </div>}
    {wording.length > 0 && <p className="rcf-brief small" dir="auto"><b>The brief also says:</b> {wording.join(' · ')}. Pick the matching requirements to filter on them.</p>}
    <div className="rcf-essentials">{essentials.map(field => <div key={field.key} className="rcf-slot" data-kind={field.kind} data-key={field.key}>
      <FilterField field={field} value={value[field.key]} disabled={disabled} options={null} optionsError={optionsError} onChange={next => set(field.key, next)} />
    </div>)}</div>
    {extras.length > 0 && <div className="rcf-fields">{extras.map(field => <div key={field.key} className="rcf-slot" data-kind={field.kind} data-key={field.key}>
      <FilterField field={field} value={value[field.key]} disabled={disabled}
        options={field.kind === 'value' ? options?.values[field.key as ValueKey] ?? null : null} optionsError={optionsError} onChange={next => set(field.key, next)} />
      {!disabled && <button type="button" className="rcf-remove" aria-label={`Remove ${field.label}`} data-tip="Remove" onClick={() => remove(field.key)}><Icon name="close" /></button>}
    </div>)}</div>}
    {!disabled && hidden.length > 0 && adding && <div className="rcf-add" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setAdding(false); setQuery(''); addButton.current?.focus(); } }}>
      <label className="sr-only" htmlFor={searchId}>Find a requirement</label>
      <div className="rcf-add-search"><Icon name="search" /><input id={searchId} ref={search} type="search" value={query} placeholder="Nationality, height, languages…" autoComplete="off" onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && matches[0]) { event.preventDefault(); add(matches[0].key); } }} />
        <button type="button" className="button button-small button-quiet" onClick={() => { setAdding(false); setQuery(''); addButton.current?.focus(); }}>Done</button></div>
      {matches.length ? ROLE_CAST_FILTER_GROUPS.map(group => { const items = matches.filter(field => field.group === group.key); if (!items.length) return null;
        return <div key={group.key} className="rcf-add-group" role="group" aria-label={group.label}><span className="rcf-add-group-name">{group.label}</span>
          <div className="rcf-chips">{items.map(field => <button key={field.key} type="button" className="chip" onClick={() => add(field.key)}><Icon name="plus" />{field.label}</button>)}</div></div>; })
        : <p className="small muted">No requirement matches “{query}”.</p>}
    </div>}
    <div className="re-panel-actions">
      {!disabled && hidden.length > 0 && !adding && <button ref={addButton} type="button" className="re-add" title={`${hidden.length} more: languages, skills, look, willingness…`} onClick={() => setAdding(true)}><Icon name="plus" />Requirement</button>}
      {active > 0 && !disabled && <button type="button" className="rcf-clear" onClick={() => { setAdded([]); onChange({}); }}>Clear all</button>}
      <InfoTip size="small" label="About who fits" title="Who fits" body="Only people who match every requirement here appear when you add cast. Anyone else stays one click away." className="re-tip" />
    </div>
  </section>;
}

function FilterField({ field, value, disabled, options, optionsError, onChange }: {
  field: RoleCastFilterField; value: Filters[string]; disabled: boolean; options: { value: string; count: number }[] | null; optionsError: boolean;
  onChange: (next: string[] | RoleCastFilterRange | true | undefined) => void;
}) {
  const id = useId();
  if (field.kind === 'flag') return <label className="rcf-flag"><input type="checkbox" checked={value === true} disabled={disabled} onChange={event => onChange(event.target.checked ? true : undefined)} />
    <span>{field.label}</span></label>;
  if (field.kind === 'range') {
    const range = (value as RoleCastFilterRange | undefined) ?? { min: null, max: null };
    const bound = (text: string) => text === '' ? null : Math.max(field.min ?? 0, Math.min(field.max ?? 999, Math.round(Number(text))));
    return <fieldset className="rcf-field rcf-range"><legend>{field.label}{field.unit && field.unit !== 'years' ? ` (${field.unit})` : ''}</legend>
      <label><span className="sr-only">{field.label} from</span><input type="number" inputMode="numeric" min={field.min} max={field.max} step={1} placeholder="From" value={range.min ?? ''} disabled={disabled}
        onChange={event => onChange({ min: bound(event.target.value), max: range.max })} /></label>
      <span aria-hidden="true">–</span>
      <label><span className="sr-only">{field.label} to</span><input type="number" inputMode="numeric" min={field.min} max={field.max} step={1} placeholder="To" value={range.max ?? ''} disabled={disabled}
        onChange={event => onChange({ min: range.min, max: bound(event.target.value) })} /></label>
      {range.min !== null && range.max !== null && range.min > range.max && <p className="field-error small">“From” is above “To”.</p>}
    </fieldset>;
  }
  const chosen = (value as string[] | undefined) ?? [];
  if (field.kind === 'enum') return <fieldset className="rcf-field"><legend>{field.label}</legend>
    <div className="rcf-chips">{field.options!.map(option => { const on = chosen.includes(option.key);
      return <button key={option.key} type="button" className="chip" aria-pressed={on} disabled={disabled}
        onClick={() => onChange(on ? chosen.filter(item => item !== option.key) : [...chosen, option.key])}>{on && <Icon name="check" />}{option.label}</button>; })}</div>
  </fieldset>;
  // Stored library values: choose from what the library holds, most common first.
  const available = (options ?? []).filter(option => !chosen.some(item => item.toLowerCase() === option.value.toLowerCase()));
  return <div className="rcf-field"><label htmlFor={id} className="rcf-label">{field.label}</label>
    {chosen.length > 0 && <div className="rcf-chips">{chosen.map(item => <span key={item} className="chip on">{item}
      {!disabled && <button type="button" aria-label={`Remove ${item}`} onClick={() => onChange(chosen.filter(other => other !== item))}><Icon name="close" /></button>}</span>)}</div>}
    <select id={id} value="" disabled={disabled || !options?.length} onChange={event => { if (event.target.value) onChange([...chosen, titleCase(event.target.value)]); }}>
      <option value="">{optionsError ? 'Could not load the choices' : options === null ? 'Loading choices…' : options.length ? `Add ${field.label.toLowerCase()}…` : 'No values in the Cast Library yet'}</option>
      {available.map(option => <option key={option.value} value={option.value}>{titleCase(option.value)} · {option.count}</option>)}
    </select>
  </div>;
}
