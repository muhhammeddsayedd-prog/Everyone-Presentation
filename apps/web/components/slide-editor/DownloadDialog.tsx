'use client';

import { useEffect, useRef, useState } from 'react';
import { api, ApiError, errorMessage } from '../api';
import { Icon } from '../Icon';
import { Modal } from '../ui/Overlay';
import type { DownloadFormat } from '../../../../packages/domain/src/download-filename';

/** What the package endpoint answers (apps/web/lib/package-http.ts). */
interface PackageStatus {
  state: 'measuring' | 'rendering' | 'ready' | 'blocked' | 'failed'; format: DownloadFormat; version_id: string | null; version_no: number | null; job_id: string | null;
  download: { content_url: string; filename: string } | null; blocking: { code: string; message: string; entity_id: string | null }[];
}
type Phase = { kind: 'choose' } | { kind: 'working'; label: string } | { kind: 'done'; filename: string } | { kind: 'blocked'; items: PackageStatus['blocking'] } | { kind: 'error'; message: string; maybeRunning: boolean };
export const FORMATS: { format: DownloadFormat; title: string; description: string; extension: string; logo: string }[] = [
  { format: 'pdf', title: 'PDF', description: 'All pages, as guests see them', extension: '.pdf', logo: '/brand/formats/pdf.png' },
  { format: 'pptx', title: 'PowerPoint', description: 'Editable slides', extension: '.pptx', logo: '/brand/formats/powerpoint.png' },
  { format: 'keynote', title: 'Keynote', description: 'Opens in Keynote, tuned for it', extension: '.pptx', logo: '/brand/formats/keynote.png' },
];
/** Errors that say for sure nothing more is happening (anything else after a lost answer may still be running). */
const DEFINITE = new Set(['TEMPLATE_UNAVAILABLE', 'PRESENTATION_PROCESSING_UNAVAILABLE', 'SNAPSHOT_INVALID', 'ASSET_UNAVAILABLE', 'PDF_BUDGET_EXCEEDED',
  'TEMPLATE_UPGRADE_REQUIRED', 'PPTX_TEMPLATE_UNSUPPORTED', 'PPTX_TOO_LARGE', 'PPTX_ASSET_UNSUPPORTED', 'LAYOUT_NOT_READY', 'INPUT_CHANGED', 'STALE_RESOURCE_VERSION', 'ACCESS_DENIED', 'RESOURCE_NOT_FOUND', 'VALIDATION_FAILED']);
export function maybeStillRunning(reason: unknown) {
  if (!(reason instanceof ApiError)) return true; // network loss or a timeout: the server may have accepted it
  if (DEFINITE.has(reason.code)) return false;
  return [408, 429, 502, 504].includes(reason.status) || reason.status >= 500 && reason.code === 'DEPENDENCY_UNAVAILABLE';
}
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => { const timer = setTimeout(resolve, ms); signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true }); });
async function waitForJob(id: string, signal: AbortSignal) {
  for (let n = 0; n < 400; n++) {
    const job = (await api<{ id: string; status: string; error_code?: string | null }>(`/api/v1/jobs/${encodeURIComponent(id)}`, { signal })).data;
    if (['succeeded', 'failed', 'cancelled'].includes(job.status)) return job;
    await sleep(n < 10 ? 1000 : 2500, signal);
  }
  throw new Error('This is taking longer than usual. Try again in a minute — nothing is rendered twice.');
}
/** Save a fetched file as a real download (no tab navigation), after checking its bytes against the server's hash. */
async function save(url: string, filename: string, signal: AbortSignal) {
  const response = await fetch(url, { cache: 'no-store', signal, credentials: 'same-origin' });
  if (!response.ok) { let code = 'DOWNLOAD_FAILED', message = 'The file could not be downloaded.';
    try { const body = await response.json() as { error?: { code?: string; message?: string } }; code = body.error?.code ?? code; message = body.error?.message ?? message; } catch { /* not JSON */ }
    throw new ApiError(response.status, code, message); }
  // One copy in memory: the bytes are hashed, then handed to the Blob without another read.
  const bytes = await response.arrayBuffer(); const expected = response.headers.get('x-content-sha256');
  if (expected && globalThis.crypto?.subtle) {
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
    if (digest !== expected) throw new Error('The downloaded file did not arrive intact. Try again.');
  }
  const blob = new Blob([bytes], { type: response.headers.get('content-type') ?? 'application/octet-stream' });
  const link = document.createElement('a'); const href = URL.createObjectURL(blob);
  link.href = href; link.download = filename; link.rel = 'noopener'; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}
/** Package the lane's current draft in one format and download it: measure the layout if needed, wait for the render, save the file. */
export async function packageAndDownload(seriesId: string, format: DownloadFormat, signal: AbortSignal, progress: (label: string) => void): Promise<PackageStatus> {
  for (let round = 0; round < 6; round++) {
    let status: PackageStatus;
    try {
      status = (await api<PackageStatus>(`/api/v1/presentation-series/${encodeURIComponent(seriesId)}/packages`, { method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `download-${format}-${crypto.randomUUID()}` }, body: JSON.stringify({ format }) })).data;
    } catch (reason) {
      // The slides changed between the server's reads (someone is editing): package the new draft.
      if (reason instanceof ApiError && ['INPUT_CHANGED', 'STALE_RESOURCE_VERSION'].includes(reason.code) && round < 5) { progress('The slides changed; packaging the latest…'); continue; }
      throw reason;
    }
    if (status.state === 'blocked' || status.state === 'failed') return status;
    if (status.state === 'ready' && status.download) { progress('Downloading…'); await save(status.download.content_url, status.download.filename, signal); return status; }
    if (!status.job_id) throw new Error('The presentation could not be packaged. Try again.');
    progress(status.state === 'measuring' ? 'Checking the layout…' : 'Packaging… rendering slides');
    const job = await waitForJob(status.job_id, signal);
    if (job.status !== 'succeeded') return { ...status, state: 'failed', blocking: [{ code: job.error_code ?? 'JOB_FAILED', entity_id: null,
      message: status.state === 'measuring' ? 'The layout could not be measured. Try again in a moment.' : 'The presentation could not be rendered. Try again; if it fails again, check the warnings on the slides.' }] };
  }
  throw new Error('The presentation kept changing while it was being packaged. Try again.');
}

/** Download (cycle 12): choose PDF, PowerPoint or Keynote; the current draft is packaged and saved as a file. */
export function DownloadDialog({ seriesId, title, ensureSeries, onClose, onDownloaded }: { seriesId: string | null; title: string; ensureSeries: () => Promise<string | null>; onClose: () => void; onDownloaded: () => void }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'choose' }); const [active, setActive] = useState<DownloadFormat | null>(null); const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function start(format: DownloadFormat) {
    controller.current?.abort(); const own = new AbortController(); controller.current = own;
    setActive(format); setPhase({ kind: 'working', label: 'Preparing…' });
    try {
      const id = seriesId ?? await ensureSeries(); if (!id) { setPhase({ kind: 'error', message: 'This presentation could not be prepared for download.', maybeRunning: false }); return; }
      const result = await packageAndDownload(id, format, own.signal, label => setPhase({ kind: 'working', label }));
      if (result.state === 'blocked') setPhase({ kind: 'blocked', items: result.blocking });
      else if (result.state === 'failed') setPhase({ kind: 'error', message: result.blocking[0]?.message ?? 'The presentation could not be packaged.', maybeRunning: false });
      else { setPhase({ kind: 'done', filename: result.download?.filename ?? '' }); onDownloaded(); }
    } catch (reason) {
      if (own.signal.aborted) return;
      setPhase({ kind: 'error', message: errorMessage(reason), maybeRunning: maybeStillRunning(reason) });
    }
  }
  const busy = phase.kind === 'working';
  return <Modal title={`Download · ${title}`} description="Choose a format. The file shows the presentation as it is now." onClose={() => { controller.current?.abort(); onClose(); }}
    footer={<button type="button" className="button" onClick={() => { controller.current?.abort(); onClose(); }}>{phase.kind === 'done' ? 'Done' : 'Close'}</button>}>
    <div className="download-formats" role="group" aria-label="Format" data-busy={busy || undefined}>
      {FORMATS.map(item => {
        const mine = active === item.format; const state = mine && busy ? 'working' : mine && phase.kind === 'done' ? 'done' : mine && (phase.kind === 'blocked' || phase.kind === 'error') ? 'problem' : undefined;
        return <button key={item.format} type="button" className={`download-format download-format-${item.format}`} data-state={state} disabled={busy} onClick={() => void start(item.format)}>
          <span className="download-format-title"><b>{item.title}</b><span className="download-format-description">{item.description}</span></span>
          <span className="download-format-logo" aria-hidden="true"><img src={item.logo} alt="" width={56} height={56} draggable={false} /></span>
          <span className="download-format-foot" aria-hidden="true"><span className="download-format-ext">{item.extension}</span>
            <span className="download-format-go">{state === 'working' ? <span className="download-spinner" /> : <Icon name={state === 'done' ? 'check' : 'download'} />}</span></span>
        </button>;
      })}
    </div>
    <div className="download-status" role="status" aria-live="polite">
      {phase.kind === 'working' && <p><span className="download-spinner" aria-hidden="true" /> {phase.label}</p>}
      {phase.kind === 'done' && <p><Icon name="check" /> Downloaded {phase.filename}.</p>}
      {phase.kind === 'blocked' && <div className="notice notice-error"><p><b>Fix these first:</b></p><ul>{phase.items.map((item, n) => <li key={`${item.code}:${n}`}>{item.message}</li>)}</ul>
        <p className="small">These are also marked on the slides.</p></div>}
      {phase.kind === 'error' && <div className="notice notice-error"><p>{phase.message}</p>{phase.maybeRunning && <p className="small">It may still be running. Try again: the same draft is never rendered twice.</p>}</div>}
    </div>
  </Modal>;
}
