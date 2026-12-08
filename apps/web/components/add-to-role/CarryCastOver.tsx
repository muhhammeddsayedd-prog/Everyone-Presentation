'use client';

import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CandidatePortrait } from '../CandidatePortrait';
import { Icon } from '../Icon';
import { ResponsiveModal } from '../ui/ResponsiveModal';
import { readPeople, LANE_LABEL, type PersonFacts } from './data';
import type { PersonIn } from './plan';

/** Package M (item 13): the Add-to-role popup's "Carry cast over" mode, opened through `AddToRoleDialog`'s `carry` prop.
 * The people are the cast of the slide a new slide is added next to; the target is fixed (the new slide), so there is no
 * project, role or lane to choose. Nobody is ticked to start with; "Select all" ticks everyone. Confirming hands the
 * ticked people back to the caller, which adds the slide and carries them in one change with one Undo. */
export interface CarryOver {
  /** Where the new slide goes, in words ("below Mother 2"). */
  where: string;
  /** The role of the new slide. */
  roleName: string;
  /** Called with the ticked people (possibly none); the popup closes. */
  onConfirm: (candidateIds: string[]) => void;
}

export function CarryCastOver({ people, carry, onClose, title, description }: { people: readonly PersonIn[]; carry: CarryOver; onClose: () => void; title?: string; description?: ReactNode }) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const [facts, setFacts] = useState<Record<string, PersonFacts>>({});
  const idsKey = useMemo(() => people.map(person => person.candidateId).join(','), [people]);
  useEffect(() => {
    const controller = new AbortController();
    void readPeople(idsKey.split(',').filter(Boolean), controller.signal).then(setFacts).catch(() => undefined);
    return () => controller.abort();
  }, [idsKey]);

  const all = ticked.size === people.length && people.length > 0;
  const toggle = (id: string) => setTicked(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const confirm = () => { carry.onConfirm(people.map(person => person.candidateId).filter(id => ticked.has(id))); onClose(); };
  function keys(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const boxes = [...event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    const next = boxes[boxes.indexOf(event.target as HTMLInputElement) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) { event.preventDefault(); next.focus(); }
  }

  const footer = <>
    <p className="atr-summary" aria-live="polite">{ticked.size ? `${ticked.size} of ${people.length} carried over` : 'Nobody carried over: the new slide starts empty'}</p>
    <button type="button" className="button" onClick={onClose}>Cancel</button>
    <button type="button" className="button button-primary" onClick={confirm}><Icon name="plus" />{ticked.size ? `Add slide with ${ticked.size}` : 'Add empty slide'}</button>
  </>;
  return <ResponsiveModal title={title ?? 'Carry cast over'} size="md" className="atr atr-carry" onClose={onClose} footer={footer}
    description={description ?? `A new ${carry.roleName || 'role'} slide ${carry.where}. Tick who comes along: they keep their picture and slide wording and start in the ${LANE_LABEL.pool}.`}>
    <section className="atr-section" aria-label="Cast on this slide">
      <div className="atr-people-head">
        <label className="atr-check"><input type="checkbox" checked={all} ref={node => { if (node) node.indeterminate = ticked.size > 0 && !all; }}
          onChange={event => setTicked(event.target.checked ? new Set(people.map(person => person.candidateId)) : new Set())} /><span>Select all</span></label>
      </div>
      <ul className="atr-people" onKeyDown={keys}>
        {people.map(person => {
          const info = facts[person.candidateId]; const name = info?.name ?? person.name ?? 'Unnamed person'; const on = ticked.has(person.candidateId);
          return <li key={person.candidateId} className="atr-person atr-carry-person" data-selected={on || undefined}>
            <input type="checkbox" className="atr-person-check" checked={on} onChange={() => toggle(person.candidateId)} aria-label={`Carry ${name} over`} />
            <span className="atr-person-photo"><CandidatePortrait candidateId={person.candidateId} name={name} /></span>
            <span className="atr-person-text"><strong>{name}</strong>{info?.line && <small>{info.line}</small>}</span>
          </li>;
        })}
      </ul>
    </section>
  </ResponsiveModal>;
}
