'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { Actor } from '../api';
import { Icon } from '../Icon';
import { ProgressRing } from '../jobs/ProgressRing';
import { dismissIntakeRun, pauseIntakeRun, resumeIntakeRun, useIntakeRuns, type IntakeRun } from '../../lib/cast-intake/manager';
import { allowFolder, filesFromHandle, forgetFolder, savedFolders, type SavedFolder } from '../../lib/cast-intake/resume-store';
import type { PickedFile } from '../../lib/cast-intake/folder';
import { CastIntakeSheet } from './CastIntakeSheet';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
type Open = { runId: string; workspaceId: string | null } | { files: PickedFile[]; saved: SavedFolder } | null;

/** c18 upload speed: every Bring in cast run on every page, behind one button (bottom left). Runs keep sending while
 * their panel is closed; a press reopens the panel. Folders remembered by Chrome or Edge that did not finish before a
 * reload are offered here too: Resume asks to read the folder again and sends only what is missing. */
export function IntakeRunsDock({ actor }: { actor: Actor }) {
  const runs = useIntakeRuns();
  const [saved, setSaved] = useState<SavedFolder[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const [message, setMessage] = useState('');
  const panelId = useId(); const wrap = useRef<HTMLDivElement>(null);
  const mayUpload = Boolean(actor.capabilities?.includes('cast.upload'));

  useEffect(() => { if (mayUpload) void savedFolders().then(setSaved); }, [mayUpload]);
  // A remembered folder whose run is back in memory is shown as that run.
  const waiting = saved.filter(item => !runs.some(run => run.id === item.id));
  useEffect(() => {
    if (!expanded) return;
    const outside = (event: PointerEvent) => { if (wrap.current && !wrap.current.contains(event.target as Node)) setExpanded(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false); };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [expanded]);

  if (!runs.length && !waiting.length && !open) return null;
  const sending = runs.filter(run => run.phase === 'sending');
  const total = sending.reduce((n, run) => n + run.total, 0); const sent = sending.reduce((n, run) => n + run.sent, 0);
  const percent = sending.length ? (total ? (sent / total) * 100 : null) : 100;
  const label = sending.length ? `Bringing in cast: ${sent} of ${plural(total, 'file')} sent` : waiting.length && !runs.length ? 'Cast folders not finished' : 'Bring in cast';

  async function resume(item: SavedFolder) {
    setMessage('');
    if (!(await allowFolder(item.handle))) { setMessage(`Allow reading “${item.title}” to continue, or drop the folder again.`); return; }
    try { setOpen({ files: await filesFromHandle(item.handle), saved: item }); setExpanded(false); }
    catch { setMessage(`“${item.title}” cannot be read any more (moved or renamed?). Drop the folder again.`); }
  }
  async function forget(item: SavedFolder) { await forgetFolder(item.id); setSaved(list => list.filter(other => other.id !== item.id)); }

  return <>
    {(runs.length > 0 || waiting.length > 0) && <div className="intake-dock" ref={wrap}>
      <button className="intake-dock-button" aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(value => !value)} data-state={sending.length ? 'sending' : 'idle'}>
        <ProgressRing percent={percent} size={30} stroke={3} tone={runs.some(run => run.failed) && !sending.length ? 'failed' : sending.length ? 'active' : 'succeeded'} />
        <span className="intake-dock-label">{label}</span>
      </button>
      {expanded && <div className="intake-dock-panel" id={panelId} role="dialog" aria-label="Cast folders">
        <p className="intake-dock-title"><Icon name="user-plus" /> Bring in cast</p>
        {message && <p className="intake-dock-message" role="status">{message}</p>}
        <ul className="intake-dock-list">
          {runs.map(run => <RunRow key={run.id} run={run} onOpen={() => { setOpen({ runId: run.id, workspaceId: run.workspaceId }); setExpanded(false); }} />)}
          {waiting.map(item => <li key={item.id} className="intake-dock-row">
            <div className="intake-dock-row-head"><span className="intake-dock-name" dir="auto">{item.title}</span><span className="intake-dock-state">Not finished</span></div>
            <p className="intake-dock-detail">Stopped when the page closed. Resume sends only what is missing.</p>
            <div className="intake-dock-actions">
              <button className="button button-primary" onClick={() => void resume(item)}><Icon name="upload" /> Resume</button>
              <button className="button" onClick={() => void forget(item)}>Forget</button>
            </div>
          </li>)}
        </ul>
        {sending.length > 0 && <p className="intake-dock-note">Keep this tab open while files send. You can use the rest of the app.</p>}
      </div>}
    </div>}
    {open && 'runId' in open && <CastIntakeSheet actor={actor} workspaceId={open.workspaceId} runId={open.runId} onClose={() => setOpen(null)} />}
    {open && 'files' in open && <CastIntakeSheet actor={actor} workspaceId={open.saved.workspaceId} files={open.files} handle={open.saved.handle} onClose={() => { setOpen(null); void savedFolders().then(setSaved); }} />}
  </>;
}

function RunRow({ run, onOpen }: { run: IntakeRun; onOpen: () => void }) {
  const state = run.phase === 'sending' ? 'Sending' : run.phase === 'paused' ? 'Paused' : run.failed ? `${plural(run.failed, 'file')} not sent` : 'Done';
  return <li className="intake-dock-row" data-phase={run.phase}>
    <div className="intake-dock-row-head"><span className="intake-dock-name" dir="auto">{run.title}</span><span className="intake-dock-state">{state}</span></div>
    <div className="cast-intake-bar"><progress max={run.total || 1} value={run.sent} aria-label={`${run.title}: files sent`} /><span style={{ transform: `scaleX(${run.total ? run.sent / run.total : 1})` }} aria-hidden="true" /></div>
    <p className="intake-dock-detail">{run.sent} of {plural(run.total, 'file')} sent{run.workspaceId ? '' : ' · library'}{run.error ? ` · ${run.error}` : ''}</p>
    <div className="intake-dock-actions">
      <button className="button" onClick={onOpen}>Open</button>
      {run.phase === 'sending' && <button className="button" onClick={() => pauseIntakeRun(run.id)}>Pause</button>}
      {run.phase === 'paused' && <button className="button button-primary" onClick={() => resumeIntakeRun(run.id)}><Icon name="upload" /> Continue</button>}
      {run.phase !== 'sending' && <button className="button" onClick={() => dismissIntakeRun(run.id)}>{run.phase === 'finished' ? 'Clear' : 'Stop'}</button>}
    </div>
  </li>;
}
