'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, type IconName } from '../Icon';
import { CandidatePortrait } from '../CandidatePortrait';
import type { BlankKind, PromptBlank } from './prompts';
import type { MemoryRef } from './usePromptMemory';

/* One smart blank (cycle 13, owner decisions 2026-12-06): a field that knows what it asks for. Projects, roles, people
 * and review links come from the app; every field still takes typed text. Suggestions are pills under the field and fill
 * it only when clicked. */

export interface BlankItem { label: string; ref?: MemoryRef | null }
/** A blank's value: `label` is what goes into the prompt; `ref` links it to the app (never copied); `items` holds the
 * people of a People blank or the roles of a Role order blank. */
export interface BlankValue extends BlankItem { items?: BlankItem[] }
export interface Suggestion { key: string; label: string; reason: string; icon: IconName; value: BlankValue }
export interface Choice { key: string; label: string; detail?: string; group?: string; person?: { candidateId: string; photo: { asset_id: string; thumb_asset_id: string } | null }; value: BlankValue }
export type ChoiceResult = { choices: Choice[]; note?: string };
export type ChoiceLoader = (text: string, signal: AbortSignal) => Promise<ChoiceResult>;

/** "A", "A and B", "A, B and C". */
export function joinNames(names: string[]): string {
  const list = names.filter(Boolean);
  return list.length < 2 ? list[0] ?? '' : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
}
const sameValue = (a: BlankValue | undefined, b: BlankValue) => Boolean(a) && a!.label === b.label && JSON.stringify(a!.ref ?? null) === JSON.stringify(b.ref ?? null)
  && JSON.stringify(a!.items ?? null) === JSON.stringify(b.items ?? null);

export interface FieldProps {
  blank: PromptBlank; index: number; value: BlankValue | undefined; onChange: (value: BlankValue | undefined) => void;
  suggestions: Suggestion[]; register: (element: HTMLInputElement | HTMLTextAreaElement | null) => void;
  onFocus: () => void; onEnter: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  /** Bumped when a project change cleared this field: it flashes once. */ resetToken: number;
  load?: ChoiceLoader; library?: ChoiceLoader;
}

const PLACEHOLDER: Record<BlankKind, string> = {
  project: 'Choose a project, or type one', role: 'Choose a role, or type one', person: 'Choose a person, or type a name', people: 'Add people, or type names',
  number: 'Leave empty for Claude to ask', link: 'Choose a review link, or type who it was for', roleOrder: 'Type the order, or start from the current one', text: 'Leave empty for Claude to ask',
};

export function BlankField(props: FieldProps) {
  const { blank, index, value, onChange, suggestions, resetToken } = props;
  const filled = Boolean(value?.label.trim());
  const shown = suggestions.filter(item => !sameValue(value, item.value));
  const labelId = useId();
  let control: ReactNode;
  if (blank.kind === 'number') control = <NumberControl {...props} labelId={labelId} />;
  else if (blank.kind === 'people') control = <PeopleControl {...props} labelId={labelId} />;
  else if (blank.kind === 'roleOrder' && value?.items?.length) control = <OrderControl {...props} labelId={labelId} />;
  else if (props.load) control = <Combo {...props} labelId={labelId} />;
  else control = <TextControl {...props} labelId={labelId} />;
  return <div className="cp-field" data-filled={filled || undefined} data-linked={value?.ref || value?.items?.some(item => item.ref) || undefined} data-kind={blank.kind} style={{ '--i': index } as CSSProperties}>
    {resetToken > 0 && <span key={resetToken} className="cp-field-flash" aria-hidden="true" />}
    <span className="cp-field-label" id={labelId}><span className="cp-field-dot" aria-hidden="true" />{blank.label}
      {(value?.ref || value?.items?.some(item => item.ref)) && <span className="cp-field-linked"><Icon name="link" />In the app</span>}</span>
    {control}
    {shown.length > 0 && <div className="cp-suggest" role="group" aria-label={`Suggestions for ${blank.label}`}>
      {shown.map(item => <button key={item.key} type="button" className="cp-pill" onMouseDown={event => event.preventDefault()}
        onClick={() => onChange(item.value)} aria-label={`Use ${item.label} (${item.reason})`}>
        <Icon name={item.icon} /><span className="cp-pill-label">{item.label}</span><span className="cp-pill-why">{item.reason}</span></button>)}
    </div>}
  </div>;
}

function TextControl({ blank, value, onChange, register, onFocus, onEnter, index, labelId }: FieldProps & { labelId: string }) {
  const common = {
    ref: register, value: value?.label ?? '', 'aria-labelledby': labelId, 'data-autofocus': index === 0 || undefined, onFocus,
    placeholder: blank.multiline ? 'Type or paste, or leave it for Claude to ask' : PLACEHOLDER[blank.kind],
    onChange: (event: { target: { value: string } }) => onChange(event.target.value ? { label: event.target.value, ref: null } : undefined),
    onKeyDown: onEnter,
  };
  return blank.multiline || blank.kind === 'roleOrder' ? <textarea rows={blank.key.includes('breakdown') ? 5 : blank.kind === 'roleOrder' ? 2 : 3} {...common} />
    : <input type="text" autoComplete="off" {...common} />;
}

function NumberControl({ value, onChange, register, onFocus, onEnter, index, labelId }: FieldProps & { labelId: string }) {
  const current = Number.parseInt(value?.label ?? '', 10);
  const step = (delta: number) => { const next = Math.min(99, Math.max(0, (Number.isFinite(current) ? current : 0) + delta)); onChange({ label: String(next), ref: null }); };
  return <div className="cp-number">
    <button type="button" className="icon-button icon-button-small" aria-label="One fewer" onClick={() => step(-1)} disabled={!Number.isFinite(current) || current <= 0}><Icon name="minus" /></button>
    <input ref={register} type="text" inputMode="numeric" autoComplete="off" aria-labelledby={labelId} data-autofocus={index === 0 || undefined} placeholder="Leave empty for Claude to ask"
      value={value?.label ?? ''} onFocus={onFocus} onKeyDown={event => { if (event.key === 'ArrowUp') { event.preventDefault(); step(1); } else if (event.key === 'ArrowDown') { event.preventDefault(); step(-1); } else onEnter(event); }}
      onChange={event => { const text = event.target.value.replace(/[^0-9]/gu, '').slice(0, 2); onChange(text ? { label: text, ref: null } : undefined); }} />
    <button type="button" className="icon-button icon-button-small" aria-label="One more" onClick={() => step(1)} disabled={Number.isFinite(current) && current >= 99}><Icon name="plus" /></button>
  </div>;
}

function OrderControl({ value, onChange, labelId }: FieldProps & { labelId: string }) {
  const items = value?.items ?? [];
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length) return;
    const next = [...items]; const [item] = next.splice(from, 1); next.splice(to, 0, item);
    onChange({ label: next.map(row => row.label).join(', '), ref: null, items: next });
  };
  return <div className="cp-order-wrap">
    <ol className="cp-order" aria-labelledby={labelId}>
      {items.map((item, at) => <li key={item.label + at} className="cp-order-row">
        <span className="cp-order-no" aria-hidden="true">{at + 1}</span><span className="cp-order-name">{item.label}</span>
        <button type="button" className="icon-button icon-button-small" aria-label={`Move ${item.label} up`} disabled={at === 0} onClick={() => move(at, at - 1)}><Icon name="arrow-up" /></button>
        <button type="button" className="icon-button icon-button-small" aria-label={`Move ${item.label} down`} disabled={at === items.length - 1} onClick={() => move(at, at + 1)}><Icon name="arrow-down" /></button>
      </li>)}
    </ol>
    <button type="button" className="cp-link-button" onClick={() => onChange(undefined)}>Type the order instead</button>
  </div>;
}

function PeopleControl(props: FieldProps & { labelId: string }) {
  const { value, onChange } = props;
  const items = value?.items ?? [];
  const set = (next: BlankItem[]) => onChange(next.length ? { label: joinNames(next.map(item => item.label)), ref: null, items: next } : undefined);
  return <div className="cp-people">
    {items.length > 0 && <ul className="cp-people-chips" aria-label={`${props.blank.label} chosen`}>
      {items.map(item => <li key={item.label + JSON.stringify(item.ref ?? null)} className="cp-person-chip" data-linked={item.ref ? true : undefined}>
        <span>{item.label}</span>
        <button type="button" aria-label={`Remove ${item.label}`} onClick={() => set(items.filter(other => other !== item))}><Icon name="close" /></button></li>)}
    </ul>}
    <Combo {...props} multi onPick={picked => { if (!items.some(item => item.label === picked.label && JSON.stringify(item.ref ?? null) === JSON.stringify(picked.ref ?? null))) set([...items, { label: picked.label, ref: picked.ref ?? null }]); }} />
  </div>;
}

/** A text box with a list of choices from the app under it (combobox). Typing filters; the typed text is always usable. */
function Combo({ blank, value, onChange, register, onFocus, onEnter, index, labelId, load, library, multi, onPick }: FieldProps & { labelId: string; multi?: boolean; onPick?: (value: BlankValue) => void }) {
  const listId = useId();
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'app' | 'library'>('app');
  const [result, setResult] = useState<{ key: string; status: 'loading' | 'ready' | 'failed'; data: ChoiceResult }>({ key: '', status: 'loading', data: { choices: [] } });
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement | null>(null);
  const text = multi ? draft : value?.label ?? '';
  // A value already chosen from the app shows every choice, not just itself.
  const query = !multi && value?.ref ? '' : text;
  const loader = mode === 'library' ? library : load;
  const requestKey = `${mode}|${query}`;
  useEffect(() => {
    if (!open || !loader) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setResult(current => ({ key: requestKey, status: 'loading', data: current.key.split('|')[0] === mode ? current.data : { choices: [] } }));
      loader(query, controller.signal)
        .then(data => { if (!controller.signal.aborted) { setResult({ key: requestKey, status: 'ready', data }); setActive(-1); } })
        .catch(() => { if (!controller.signal.aborted) setResult({ key: requestKey, status: 'failed', data: { choices: [] } }); });
    }, 160);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, loader, query, mode, requestKey]);

  const choices = result.data.choices;
  const typed = text.trim();
  const exact = choices.some(choice => choice.label.toLocaleLowerCase() === typed.toLocaleLowerCase());
  const asTyped = typed && !exact && !(value?.ref && !multi) ? { key: '__typed', label: typed, value: { label: typed, ref: null } as BlankValue } : null;
  const options = [...choices, ...(asTyped ? [asTyped as Choice] : [])];
  const pick = (choice: Choice) => {
    if (multi) { onPick?.(choice.value); setDraft(''); input.current?.focus(); }
    else { onChange(choice.value); setOpen(false); setMode('app'); }
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); if (!open) setOpen(true); setActive(at => Math.min(options.length - 1, at + 1)); return; }
    if (event.key === 'ArrowUp') { event.preventDefault(); setActive(at => Math.max(-1, at - 1)); return; }
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); setMode('app'); return; }
    if (event.key === 'Enter' && open && active >= 0 && options[active]) { event.preventDefault(); pick(options[active]); return; }
    if (event.key === 'Enter' && multi && typed) { event.preventDefault(); pick({ key: '__typed', label: typed, value: { label: typed, ref: null } }); return; }
    if (event.key === 'Tab') setOpen(false);
    if (event.key === 'Enter') setOpen(false);
    onEnter(event);
  };
  const groups: { name: string | undefined; rows: { choice: Choice; at: number }[] }[] = [];
  options.forEach((choice, at) => { const name = choice.key === '__typed' ? '__typed' : choice.group; const last = groups.at(-1);
    if (last && last.name === name) last.rows.push({ choice, at }); else groups.push({ name, rows: [{ choice, at }] }); });
  const loading = result.key !== requestKey || result.status === 'loading';
  return <div className="cp-combo" data-open={open || undefined}>
    <div className="cp-combo-box">
      <input ref={element => { input.current = element; register(element); }} type="text" autoComplete="off" role="combobox" aria-labelledby={labelId}
        aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        data-autofocus={index === 0 || undefined} placeholder={PLACEHOLDER[blank.kind]} value={text}
        onFocus={() => { onFocus(); setOpen(true); }} onBlur={() => setTimeout(() => { if (document.activeElement !== input.current) { setOpen(false); setMode('app'); } }, 120)}
        onChange={event => { const next = event.target.value; setOpen(true); setActive(-1);
          if (multi) setDraft(next); else onChange(next ? { label: next, ref: null } : undefined); }}
        onKeyDown={keys} />
      {load && <button type="button" className="cp-combo-toggle" tabIndex={-1} aria-hidden="true" onMouseDown={event => event.preventDefault()}
        onClick={() => { setOpen(state => !state); input.current?.focus(); }}><Icon name="chevron-down" /></button>}
    </div>
    {open && <div className="cp-combo-pop">
      {mode === 'library' && <div className="cp-combo-head"><span><Icon name="search" />Cast library</span>
        <button type="button" className="cp-link-button" onMouseDown={event => event.preventDefault()} onClick={() => setMode('app')}>Back to this project</button></div>}
      <ul id={listId} role="listbox" aria-labelledby={labelId} className="cp-combo-list">
        {groups.map(group => <li key={group.name ?? 'none'} role="presentation" className="cp-combo-group">
          {group.name && group.name !== '__typed' && <span className="cp-combo-group-name" aria-hidden="true">{group.name}</span>}
          <ul role="group" aria-label={group.name && group.name !== '__typed' ? group.name : undefined}>
            {group.rows.map(({ choice, at }) => <li key={choice.key} id={`${listId}-${at}`} role="option" aria-selected={at === active}
              className="cp-combo-option" data-active={at === active || undefined} data-typed={choice.key === '__typed' || undefined}
              onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActive(at)} onClick={() => pick(choice)}>
              {choice.person ? <span className="cp-combo-avatar" aria-hidden="true"><CandidatePortrait candidateId={choice.person.candidateId} name={choice.label} hint={choice.person.photo ? { photo: choice.person.photo, frameAssetId: null } : undefined} /></span>
                : choice.key === '__typed' ? <span className="cp-combo-icon" aria-hidden="true"><Icon name="edit" /></span> : null}
              <span className="cp-combo-text"><span className="cp-combo-label">{choice.key === '__typed' ? <>Use “{choice.label}” as typed</> : choice.label}</span>
                {choice.detail && <span className="cp-combo-detail">{choice.detail}</span>}</span>
              {!multi && value?.ref && sameValue(value, choice.value) && <Icon name="check" />}
            </li>)}
          </ul>
        </li>)}
      </ul>
      {loading && <p className="cp-combo-note" role="status"><span className="cp-combo-spin" aria-hidden="true" />Loading…</p>}
      {!loading && result.status === 'failed' && <p className="cp-combo-note" role="status">Could not load the list. Type it instead.</p>}
      {!loading && result.status === 'ready' && !choices.length && <p className="cp-combo-note" role="status">{result.data.note ?? (query ? `Nothing matches “${query}”.` : 'Nothing to choose yet. Type it instead.')}</p>}
      {library && mode === 'app' && <button type="button" className="cp-combo-library" onMouseDown={event => event.preventDefault()} onClick={() => { setMode('library'); setActive(-1); }}>
        <Icon name="search" />Search the library{query ? ` for “${query}”` : ''}</button>}
    </div>}
  </div>;
}
