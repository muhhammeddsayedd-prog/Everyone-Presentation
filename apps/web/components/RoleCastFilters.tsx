'use client';

import { useEffect, useId, useState } from 'react';
import { ROLE_CAST_FILTER_FIELDS, ROLE_CAST_FILTER_GROUPS, type RoleCastFilterField, type RoleCastFilterRange, type RoleCastFilters as Filters }
  from '../../../packages/domain/src/role-cast-filters';
import { api } from './api';
import { Icon } from './Icon';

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

/**
 * Who fits a role: structured requirements only (owner decision 2026-12-02). Closed options are chips, stored library
 * values are chosen from a list, ages and heights are whole-number ranges, yes/no facts are checkboxes. No free text.
 * OR within a requirement, AND across requirements; a person whose profile does not give a filtered fact does not fit.
 */
export function RoleCastFilters({ value, onChange, disabled, fitSummary }: {
  value: Filters; onChange: (next: Filters) => void; disabled: boolean; fitSummary?: React.ReactNode;
}) {
  const [options, setOptions] = useState<FilterOptions | null>(null); const [optionsError, setOptionsError] = useState(false);
  useEffect(() => { let live = true; readOptions().then(read => { if (live) setOptions(read); }).catch(() => { if (live) setOptionsError(true); }); return () => { live = false; }; }, []);
  const set = (key: string, next: string[] | RoleCastFilterRange | true | undefined) => {
    const copy = { ...value };
    if (next === undefined || Array.isArray(next) && !next.length || !Array.isArray(next) && next !== true && next.min === null && next.max === null) delete copy[key];
    else copy[key] = next;
    onChange(copy);
  };
  const active = Object.keys(value).length;
  return <div className="rcf" data-disabled={disabled || undefined}>
    <div className="rcf-head">
      <div><h4>Who fits this role</h4><p className="small muted">Only people who match every requirement you choose appear when you add cast. Someone whose profile doesn’t give a fact you filter on is hidden too.</p></div>
      <div className="rcf-head-side">{active > 0 ? <span className="badge rcf-count">{active} {active === 1 ? 'requirement' : 'requirements'}</span> : <span className="badge">Everyone fits</span>}
        {active > 0 && !disabled && <button type="button" className="button button-small button-quiet" onClick={() => onChange({})}>Clear all</button>}</div>
    </div>
    {fitSummary}
    {ROLE_CAST_FILTER_GROUPS.map(group => {
      const fields = ROLE_CAST_FILTER_FIELDS.filter(field => field.group === group.key);
      const used = fields.filter(field => value[field.key] !== undefined).length;
      return <details key={group.key} className="rcf-group" open={group.key === 'identity' || used > 0 || undefined}>
        <summary><span className="rcf-group-name">{group.label}</span>{used > 0 && <span className="badge rcf-group-badge">{used}</span>}<Icon name="chevron-down" /></summary>
        <div className="rcf-fields">{fields.map(field => <FilterField key={field.key} field={field} value={value[field.key]} disabled={disabled}
          options={field.kind === 'value' ? options?.values[field.key as ValueKey] ?? null : null} optionsError={optionsError} onChange={next => set(field.key, next)} />)}</div>
      </details>;
    })}
  </div>;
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
