'use client';

import { useId, useRef, useState } from 'react';
import type { Project } from '../api';
import { errorMessage } from '../api';
import { ErrorNotice } from '../Feedback';
import { Icon } from '../Icon';
import { ProjectDetails } from '../ProjectDetails';
import { Modal } from '../ui/Overlay';
import type { ProjectGroup } from './folder-api';

/** Rename or change the client: the shared project details form (saves to the central record as you type). */
export function EditProjectDialog({ project, onSaved, onClose, onDirtyChange }: { project: Project; onSaved: (project: Project) => void; onClose: () => void; onDirtyChange: (dirty: boolean) => void }) {
  return <Modal title={`Rename or change client`} description="Changes save to the shared project for everyone." onClose={onClose} wide
    footer={<button type="button" className="button button-primary" onClick={onClose}>Done</button>}>
    <ProjectDetails project={project} onSaved={onSaved} onDirtyChange={onDirtyChange} />
  </Modal>;
}

/** Move a project folder into a group folder, back to the top level, or into a new group. */
export function MoveDialog({ name, current, groups, onMove, onClose }: {
  name: string; current: string | null; groups: readonly ProjectGroup[];
  onMove: (target: { groupId: string | null } | { newGroup: string }) => Promise<void>; onClose: () => void;
}) {
  const [choice, setChoice] = useState<string>(current ?? 'top');
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const id = useId(); const input = useRef<HTMLInputElement>(null);
  const unchanged = choice === (current ?? 'top');
  const invalid = choice === 'new' && !newName.trim();
  async function submit() {
    if (busy || unchanged || invalid) return;
    setBusy(true); setError('');
    try { await onMove(choice === 'new' ? { newGroup: newName.trim() } : { groupId: choice === 'top' ? null : choice }); onClose(); }
    catch (reason) { setError(errorMessage(reason)); setBusy(false); }
  }
  const option = (value: string, label: string, hint?: string) => <label key={value} className="fd-option" data-on={choice === value || undefined}>
    <input type="radio" name={`${id}-target`} value={value} checked={choice === value} onChange={() => { setChoice(value); if (value === 'new') requestAnimationFrame(() => input.current?.focus()); }} />
    <span className="fd-option-icon" aria-hidden="true"><Icon name={value === 'top' ? 'projects' : value === 'new' ? 'plus' : 'group'} /></span>
    <span className="fd-option-text"><span>{label}</span>{hint && <span className="small muted">{hint}</span>}</span>
  </label>;
  return <Modal title={`Move ${name}`} description="Groups are shared with the team." onClose={onClose} busy={busy}
    footer={<><button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button>
      <button type="button" className="button button-primary" onClick={() => void submit()} disabled={busy || unchanged || invalid}>{busy ? 'Moving…' : 'Move'}</button></>}>
    <form className="fd-options" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <fieldset><legend className="sr-only">Where to move {name}</legend>
        {option('top', 'Projects (top level)', current === null ? 'Here now' : undefined)}
        {groups.map(group => option(group.id, group.name, group.id === current ? 'Here now' : `${group.project_count} ${group.project_count === 1 ? 'project' : 'projects'}`))}
        {option('new', 'New group')}
      </fieldset>
      {choice === 'new' && <div className="field"><label htmlFor={`${id}-name`}>Group name</label>
        <input ref={input} id={`${id}-name`} value={newName} maxLength={120} onChange={event => setNewName(event.target.value)} placeholder="For example: Q1 shoots" /></div>}
      {error && <ErrorNotice message={error} />}
    </form>
  </Modal>;
}

/** Name a new group folder, or rename one. */
export function GroupNameDialog({ title, initial = '', confirmLabel, onSubmit, onClose }: { title: string; initial?: string; confirmLabel: string; onSubmit: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(initial); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const id = useId(); const input = useRef<HTMLInputElement>(null);
  const invalid = !name.trim() || name.trim() === initial.trim();
  async function submit() {
    if (busy || invalid) return;
    setBusy(true); setError('');
    try { await onSubmit(name.trim()); onClose(); } catch (reason) { setError(errorMessage(reason)); setBusy(false); }
  }
  return <Modal title={title} description="Groups are shared with the team." onClose={onClose} busy={busy} initialFocus={input}
    footer={<><button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button>
      <button type="button" className="button button-primary" onClick={() => void submit()} disabled={busy || invalid}>{busy ? 'Saving…' : confirmLabel}</button></>}>
    <form onSubmit={event => { event.preventDefault(); void submit(); }} className="stack">
      <div className="field"><label htmlFor={`${id}-name`}>Group name</label>
        <input ref={input} id={`${id}-name`} value={name} maxLength={120} onChange={event => setName(event.target.value)} placeholder="For example: Q1 shoots" /></div>
      {error && <ErrorNotice message={error} />}
    </form>
  </Modal>;
}
