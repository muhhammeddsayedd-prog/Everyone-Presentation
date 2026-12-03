'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

/** What the server rows say right now (CandidateUploadStatus reports it). */
export type UploadSummary = { uploading: number; processing: number; ready: number; attention: number; failed: number };
export const EMPTY_SUMMARY: UploadSummary = { uploading: 0, processing: 0, ready: 0, attention: 0, failed: 0 };

type Props = {
  /** null until the server rows were read once (that first read is the baseline, not news). */
  summary: UploadSummary | null;
  /** Files chosen in this tab that the server has not reserved yet (they count as uploading). */
  queued: number;
  /** Confirmed bytes of this tab's running transfers; null when nothing is transferring. */
  bytes: { offset: number; size: number } | null;
  /** Show the icon even with nothing in it (the user may upload). */
  canUpload: boolean;
  /** A file was just chosen: the icon catches it. Bump to replay. */
  catchToken: number;
  children: ReactNode;
};

type Mood = 'idle' | 'running' | 'attention' | 'done';
const CELEBRATE_MS = 2200;

/** Owner 2026-12-03: every upload lives behind one icon. The icon shows how many are running (a live ring, the
 * byte progress while a file is transferring), pops a green check when something finishes and nudges when one
 * needs attention; a click opens the popup with the whole queue. The popup stays mounted so transfers and the
 * file chooser keep working while it is closed. */
export function UploadTray({ summary: reported, queued, bytes, canUpload, catchToken, children }: Props) {
  const [open, setOpen] = useState(false);
  const [celebrate, setCelebrate] = useState(0);
  const [nudge, setNudge] = useState(0);
  const [announce, setAnnounce] = useState('');
  const button = useRef<HTMLButtonElement>(null); const panel = useRef<HTMLDivElement>(null);
  const panelId = useId(); const titleId = useId();
  const summary = reported ?? EMPTY_SUMMARY;

  const running = summary.uploading + summary.processing + queued;
  const attention = summary.attention + summary.failed;
  const total = running + summary.ready + attention;

  // Finished or failed since the last read: celebrate / nudge once. The first read only sets the baseline.
  // Derived while rendering (the parent keeps the same object until a count changes).
  const [celebrating, setCelebrating] = useState(false);
  const [base, setBase] = useState<UploadSummary | null>(null);
  if (reported && reported !== base) {
    setBase(reported);
    if (base) {
      const finished = reported.ready - base.ready;
      const troubled = reported.attention + reported.failed - base.attention - base.failed;
      if (finished > 0) { setCelebrate(value => value + 1); setCelebrating(true); setAnnounce(`${finished} ${finished === 1 ? 'upload is' : 'uploads are'} ready.`); }
      if (troubled > 0) { setNudge(value => value + 1); setAnnounce(`${troubled} ${troubled === 1 ? 'upload needs' : 'uploads need'} attention.`); }
    }
  }
  useEffect(() => { if (!celebrate) return; const timer = setTimeout(() => setCelebrating(false), CELEBRATE_MS); return () => clearTimeout(timer); }, [celebrate]);

  // Closes on Escape (focus back to the icon; preventDefault keeps the sheet's focus trap from closing the sheet too) and on a press outside; confirm dialogs above it are left alone.
  useEffect(() => {
    if (!open) return;
    function down(event: PointerEvent) {
      const target = event.target as Element | null;
      if (!target || panel.current?.contains(target) || button.current?.contains(target)) return;
      if (target.closest?.('[role="alertdialog"], .confirm-dialog')) return;
      setOpen(false);
    }
    function key(event: KeyboardEvent) { if (event.key === 'Escape' && panel.current?.contains(document.activeElement)) { event.preventDefault(); setOpen(false); button.current?.focus(); } }
    document.addEventListener('pointerdown', down, true); document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key, true); };
  }, [open]);
  useEffect(() => { if (open) requestAnimationFrame(() => panel.current?.focus()); }, [open]);

  const mood: Mood = celebrating ? 'done' : attention && !running ? 'attention' : running ? 'running' : 'idle';
  const fraction = bytes && bytes.size > 0 ? Math.min(1, bytes.offset / bytes.size) : null;
  const visible = canUpload || total > 0;
  const parts = [running && `${running} in progress`, summary.ready && `${summary.ready} ready`, attention && `${attention} need${attention === 1 ? 's' : ''} attention`].filter(Boolean).join(', ');
  const R = 25; const C = 2 * Math.PI * R;

  return <div className="upload-tray" data-mood={mood} data-open={open || undefined}>
    {visible && <button ref={button} type="button" className="upload-tray-button" aria-haspopup="dialog" aria-expanded={open} aria-controls={panelId}
      aria-label={`Uploads${parts ? `: ${parts}` : ''}`} onClick={() => setOpen(value => !value)}>
      <svg className="upload-tray-ring" viewBox="0 0 56 56" aria-hidden="true">
        <circle className="upload-tray-track" cx="28" cy="28" r={R} />
        {mood === 'running' && (fraction === null
          ? <circle key="spin" className="upload-tray-arc is-spinning" cx="28" cy="28" r={R} strokeDasharray={`${C * .28} ${C}`} />
          : <circle key="bytes" className="upload-tray-arc" cx="28" cy="28" r={R} strokeDasharray={`${C} ${C}`} strokeDashoffset={C * (1 - fraction)} />)}
      </svg>
      <span key={`catch-${catchToken}`} className={`upload-tray-glyph${catchToken ? ' is-catching' : ''}`} aria-hidden="true">
        {mood === 'done' ? <span key={`done-${celebrate}`} className="upload-tray-check"><Icon name="check" /></span> : <Icon name="upload" />}
      </span>
      {mood === 'done' && <span key={`burst-${celebrate}`} className="upload-tray-burst" aria-hidden="true">{Array.from({ length: 8 }, (_, n) => <i key={n} style={{ ['--n' as string]: n }} />)}</span>}
      {running > 0 && <span key={`count-${running}`} className="upload-tray-count" aria-hidden="true">{running > 99 ? '99+' : running}</span>}
      {attention > 0 && <span key={`warn-${nudge}`} className="upload-tray-alert" aria-hidden="true" />}
    </button>}
    <span className="sr-only" role="status">{announce}</span>
    <div ref={panel} id={panelId} className="upload-tray-panel" role="dialog" aria-modal="false" aria-labelledby={titleId} tabIndex={-1}>
      <header className="upload-tray-head">
        <div className="upload-tray-head-text">
          <span className="upload-tray-eyebrow"><span className="upload-tray-live" />Uploads</span>
          <h3 id={titleId}>{running ? `${running} ${running === 1 ? 'file' : 'files'} on the way` : total ? 'All caught up' : 'Nothing uploading'}</h3>
          <p>Processing continues on the server if you leave this page.</p>
        </div>
        <button type="button" className="upload-tray-close" aria-label="Close uploads" onClick={() => { setOpen(false); button.current?.focus(); }}><Icon name="close" /></button>
        <ul className="upload-tray-stats" aria-label="Upload counts">
          <li data-tone="run"><strong>{running}</strong>In progress</li>
          <li data-tone="ok"><strong>{summary.ready}</strong>Ready</li>
          <li data-tone="warn"><strong>{attention}</strong>Attention</li>
        </ul>
        {total > 0 && <div className="upload-tray-meter" aria-hidden="true">{summary.ready > 0 && <span data-tone="ok" style={{ flexGrow: summary.ready }} />}{running > 0 && <span data-tone="run" style={{ flexGrow: running }} />}{attention > 0 && <span data-tone="warn" style={{ flexGrow: attention }} />}</div>}
      </header>
      <div className="upload-tray-body">{children}{total === 0 && <p className="upload-tray-empty"><Icon name="film" />Introduction videos you upload show here while they transfer and process.</p>}</div>
    </div>
  </div>;
}
