'use client';

import { useId, useState } from 'react';
import { AVAILABILITY_LABEL, AVAILABILITY_NOTE_LIMIT, AVAILABILITY_STATUSES, availabilityChanged, availabilitySummary, sharedAvailability,
  type ProjectAvailability, type ProjectAvailabilitySet, type ProjectAvailabilityStatus } from '../../../../packages/domain/src/project-availability';
import { errorMessage } from '../api';
import { saveAvailability } from './availability-store';

/** What a person's dot says: the status, the dates and who changed it when. */
export function availabilityTip(item: ProjectAvailability): string {
  return `${availabilitySummary(item)}${item.note ? ` — ${item.note}` : ''}. ${availabilityChanged(item)}`;
}

/** A small coloured dot: green Available, red Not available, amber Checking. Nothing when the status is not set. */
export function AvailabilityDot({ item, className = '' }: { item: ProjectAvailability | null | undefined; className?: string }) {
  if (!item) return null;
  const tip = availabilityTip(item);
  return <span className={`avail-dot ${className}`.trim()} data-status={item.status} role="img" aria-label={tip} title={tip} />;
}

export interface AvailabilityPerson { id: string; name: string }

/** Sets the availability of one or several people of a project. With one person the form starts from what is saved; with
 * several it starts empty and only what is filled in changes (an untouched note or date keeps each person's own). */
export function AvailabilityEditor({ workspaceId, people, saved, canWrite, onDone }: {
  workspaceId: string; people: readonly AvailabilityPerson[]; saved: ReadonlyMap<string, ProjectAvailability>; canWrite: boolean; onDone: (message: string | null) => void;
}) {
  const id = useId(); const single = people.length === 1 ? saved.get(people[0].id) ?? null : null;
  const shared = sharedAvailability(people.map(person => saved.get(person.id)));
  const [status, setStatus] = useState<ProjectAvailabilityStatus | null>(shared === 'mixed' ? null : shared);
  const [note, setNote] = useState(single?.note ?? ''); const [from, setFrom] = useState(single?.available_from ?? ''); const [until, setUntil] = useState(single?.available_until ?? '');
  const [touched, setTouched] = useState({ note: false, dates: false });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const anySet = people.some(person => saved.has(person.id));
  const who = people.length === 1 ? people[0].name : `${people.length} people`;
  const datesWrong = Boolean(from && until && from > until);

  async function save(clear = false) {
    if (!clear && !status) { setError('Choose Available, Not available or Checking.'); return; }
    if (datesWrong) { setError('The first date must be on or before the last date.'); return; }
    const input: ProjectAvailabilitySet = { workspace_candidate_ids: people.map(person => person.id), status: clear ? null : status };
    if (!clear && (people.length === 1 || touched.note)) input.note = note.trim() || null;
    if (!clear && (people.length === 1 || touched.dates)) { input.available_from = from || null; input.available_until = until || null; }
    setBusy(true); setError('');
    try {
      await saveAvailability(workspaceId, input);
      onDone(clear ? `Availability cleared for ${who}.` : `${who}: ${AVAILABILITY_LABEL[status!]}.`);
    } catch (reason) { setError(errorMessage(reason)); setBusy(false); }
  }

  return <form className="avail-editor" onSubmit={event => { event.preventDefault(); void save(); }} aria-describedby={`${id}-scope`}>
    <p id={`${id}-scope`} className="small muted">{people.length === 1 ? 'For this project only.' : `${people.length} people, for this project only.`}{shared === 'mixed' && ' They have different statuses now.'}</p>
    <div className="segmented avail-status" role="radiogroup" aria-label="Availability">
      {AVAILABILITY_STATUSES.map(value => <button key={value} type="button" role="radio" aria-checked={status === value} data-status={value} disabled={!canWrite || busy}
        onClick={() => setStatus(value)}><span className="avail-dot" data-status={value} aria-hidden="true" />{AVAILABILITY_LABEL[value]}</button>)}
    </div>
    <div className="avail-dates">
      <div className="field"><label htmlFor={`${id}-from`}>From <span className="muted">(optional)</span></label>
        <input id={`${id}-from`} type="date" value={from} max={until || undefined} disabled={!canWrite || busy} onChange={event => { setFrom(event.target.value); setTouched(value => ({ ...value, dates: true })); }} /></div>
      <div className="field"><label htmlFor={`${id}-until`}>Until <span className="muted">(optional)</span></label>
        <input id={`${id}-until`} type="date" value={until} min={from || undefined} disabled={!canWrite || busy} onChange={event => { setUntil(event.target.value); setTouched(value => ({ ...value, dates: true })); }} /></div>
    </div>
    <div className="field"><label htmlFor={`${id}-note`}>Note <span className="muted">(optional, team only)</span></label>
      <textarea id={`${id}-note`} rows={2} dir="auto" maxLength={AVAILABILITY_NOTE_LIMIT} value={note} disabled={!canWrite || busy} placeholder={people.length > 1 && !touched.note ? 'Leave empty to keep each person’s note' : 'For example: travelling, call the agent first'}
        onChange={event => { setNote(event.target.value); setTouched(value => ({ ...value, note: true })); }} /></div>
    <p className="small muted avail-hint">Client links show the status and the dates. The note stays with the team.</p>
    {single && <p className="small muted avail-changed">{availabilityChanged(single)}</p>}
    {error && <p className="small text-warn" role="alert">{error}</p>}
    {!canWrite && <p className="small muted">You can see availability; changing it needs write access to this project.</p>}
    <div className="avail-actions">
      {anySet && <button type="button" className="button button-small button-quiet" disabled={!canWrite || busy} onClick={() => void save(true)}>Clear</button>}
      <button type="submit" className="button button-small button-primary" disabled={!canWrite || busy || !status || datesWrong}>{busy ? 'Saving…' : 'Save'}</button>
    </div>
  </form>;
}
