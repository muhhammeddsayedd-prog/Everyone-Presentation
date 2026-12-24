'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { api, ApiError, errorMessage } from '../api';
import { Icon } from '../Icon';
import { Modal } from '../ui/Overlay';
import { useToast, type ToastInput } from '../ui/Toast';
import type { DownloadFormat } from '../../../../packages/domain/src/download-filename';

/** What the package endpoint answers (apps/web/lib/package-http.ts). */
interface PackageStatus {
  state: 'measuring' | 'rendering' | 'ready' | 'blocked' | 'failed'; format: DownloadFormat; version_id: string | null; version_no: number | null; job_id: string | null;
  download: { content_url: string; filename: string; download_url?: string; sha256?: string } | null; blocking: { code: string; message: string; entity_id: string | null }[];
  attempt_id?: string | null; checked?: boolean;
}
type Phase = { kind: 'working'; label: string } | { kind: 'done'; filename: string } | { kind: 'blocked'; items: PackageStatus['blocking'] } | { kind: 'error'; message: string; maybeRunning: boolean };
export const FORMATS: { format: DownloadFormat; title: string; description: string; extension: string; logo: string }[] = [
  { format: 'pdf', title: 'PDF', description: 'All pages, as guests see them', extension: '.pdf', logo: '/brand/formats/pdf.png' },
  { format: 'pptx', title: 'PowerPoint', description: 'Editable slides', extension: '.pptx', logo: '/brand/formats/powerpoint.png' },
  { format: 'keynote', title: 'Keynote', description: 'Opens in Keynote, tuned for it', extension: '.pptx', logo: '/brand/formats/keynote.png' },
];
/** Errors that say for sure nothing more is happening (anything else after a lost answer may still be running). */
const DEFINITE = new Set(['TEMPLATE_UNAVAILABLE', 'PRESENTATION_PROCESSING_UNAVAILABLE', 'SNAPSHOT_INVALID', 'ASSET_UNAVAILABLE', 'PDF_BUDGET_EXCEEDED',
  'TEMPLATE_UPGRADE_REQUIRED', 'PPTX_TEMPLATE_UNSUPPORTED', 'PPTX_TOO_LARGE', 'PPTX_ASSET_UNSUPPORTED', 'LAYOUT_NOT_READY', 'INPUT_CHANGED', 'STALE_RESOURCE_VERSION', 'ACCESS_DENIED', 'RESOURCE_NOT_FOUND', 'VALIDATION_FAILED']);
export function maybeStillRunning(reason: unknown) {
  if (reason instanceof ServiceWaitError) return true; // queued: it runs when the service is back
  if (!(reason instanceof ApiError)) return true; // network loss or a timeout: the server may have accepted it
  if (DEFINITE.has(reason.code)) return false;
  return [408, 429, 502, 504].includes(reason.status) || reason.status >= 500 && reason.code === 'DEPENDENCY_UNAVAILABLE';
}
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => { const timer = setTimeout(resolve, ms); signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true }); });
/** A job nobody has started after this long means the rendering service is not running: say so instead of waiting forever.
 * c15: 3 minutes (was 90 s). Downloads are offered before bulk scans (m62), but a lane that is already busy with a long video
 * finishes it first, so a healthy service can take more than 90 s to start; a job that was ever claimed (attempt > 0) has
 * started, even if it is waiting between steps. */
export const QUEUE_PATIENCE_MS = 180_000; const QUEUE_NOTICE_MS = 20_000;
export class ServiceWaitError extends Error {}
interface JobState { id: string; status: string; attempt?: number; error_code?: string | null }
export async function waitForJob(id: string, signal: AbortSignal, onQueued: (label: string) => void, options: { read?: (id: string, signal: AbortSignal) => Promise<JobState>; sleep?: (ms: number, signal: AbortSignal) => Promise<void>; now?: () => number } = {}) {
  const read = options.read ?? (async (job: string, abort: AbortSignal) => (await api<JobState>(`/api/v1/jobs/${encodeURIComponent(job)}`, { signal: abort })).data);
  const now = options.now ?? Date.now; const pause = options.sleep ?? sleep;
  const started = now(); let everStarted = false;
  for (let n = 0; n < 400; n++) {
    const job = await read(id, signal);
    // c22: a layout check whose slides changed while it measured stops at waiting_for_input (INPUT_CHANGED); that is an end
    // too: the caller checks the new slides instead of waiting for a job that will not move again.
    if (['succeeded', 'failed', 'cancelled', 'waiting_for_input'].includes(job.status)) return job;
    if (job.status !== 'queued' || (job.attempt ?? 0) > 0) everStarted = true;
    else if (!everStarted) {
      const waited = now() - started;
      if (waited >= QUEUE_PATIENCE_MS) throw new ServiceWaitError('The rendering service has not started this download. It stays in the queue and runs as soon as the service is back; try again in a few minutes.');
      if (waited >= QUEUE_NOTICE_MS) onQueued('Waiting for the rendering service to start…');
    }
    await pause(n < 60 ? 1000 : 2000, signal);
  }
  throw new Error('This is taking longer than usual. Try again in a minute — nothing is rendered twice.');
}
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
/** Fetch a file and check its bytes against the expected hash (the server's header, or the hash the package answer gave). */
async function fetchVerified(url: string, signal: AbortSignal, init: RequestInit, expectedHash?: string) {
  const response = await fetch(url, { cache: 'no-store', signal, ...init });
  if (!response.ok) { let code = 'DOWNLOAD_FAILED', message = 'The file could not be downloaded.';
    try { const body = await response.json() as { error?: { code?: string; message?: string } }; code = body.error?.code ?? code; message = body.error?.message ?? message; } catch { /* not JSON */ }
    throw new ApiError(response.status, code, message); }
  // One copy in memory: the bytes are hashed, then handed to the Blob without another read.
  const bytes = await response.arrayBuffer(); const expected = expectedHash ?? response.headers.get('x-content-sha256');
  if (expected && globalThis.crypto?.subtle && hex(await crypto.subtle.digest('SHA-256', bytes)) !== expected) throw new Error('The downloaded file did not arrive intact. Try again.');
  return { bytes, type: response.headers.get('content-type') ?? 'application/octet-stream' };
}
/** Save a file as a real download (no tab navigation), after checking its bytes. c15: a ready PDF comes straight from private
 * Storage through its 90-second signed link (checked against the PDF's SHA-256), instead of passing through the app; if that
 * link fails for any reason the in-app route is used as before. */
async function save(download: NonNullable<PackageStatus['download']>, signal: AbortSignal) {
  let file: { bytes: ArrayBuffer; type: string } | null = null;
  if (download.download_url && download.sha256) {
    try { file = await fetchVerified(download.download_url, signal, { credentials: 'omit', mode: 'cors' }, download.sha256); file = { ...file, type: 'application/pdf' }; }
    catch (reason) { if (signal.aborted) throw reason; file = null; }
  }
  file ??= await fetchVerified(download.content_url, signal, { credentials: 'same-origin' });
  const blob = new Blob([file.bytes], { type: file.type });
  const link = document.createElement('a'); const href = URL.createObjectURL(blob);
  link.href = href; link.download = download.filename; link.rel = 'noopener'; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}
/** Package the lane's current draft in one format and download it: measure the layout if needed, wait for the render, save the file.
 * c15: later rounds send back `attempt_id` (one export attempt record per download) and, once a render started,
 * `follow_version_id` (only that version's state is read: no second review or generation while it renders). PowerPoint and
 * Keynote are ready as soon as the version exists. */
export async function packageAndDownload(seriesId: string, format: DownloadFormat, signal: AbortSignal, progress: (label: string) => void): Promise<PackageStatus> {
  let attempt: string | null = null; let follow: string | null = null;
  for (let round = 0; round < 6; round++) {
    let status: PackageStatus;
    try {
      status = (await api<PackageStatus>(`/api/v1/presentation-series/${encodeURIComponent(seriesId)}/packages`, { method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `download-${format}-${crypto.randomUUID()}` },
        body: JSON.stringify({ format, ...(follow ? { follow_version_id: follow } : {}), ...(attempt ? { attempt_id: attempt } : {}) }) })).data;
    } catch (reason) {
      // The slides changed between the server's reads (someone is editing): package the new draft.
      if (reason instanceof ApiError && ['INPUT_CHANGED', 'STALE_RESOURCE_VERSION'].includes(reason.code) && round < 5) { follow = null; progress('The slides changed; packaging the latest…'); continue; }
      throw reason;
    }
    attempt = status.attempt_id ?? attempt;
    if (status.state === 'blocked' || status.state === 'failed') return status;
    if (status.state === 'ready' && status.download) { progress('Downloading…'); await save(status.download, signal); return status; }
    if (!status.job_id) throw new Error('The presentation could not be packaged. Try again.');
    progress(status.state === 'measuring' ? 'Checking the layout…' : 'Packaging… rendering slides');
    const job = await waitForJob(status.job_id, signal, progress);
    // A finished render (even a failed one) is read back through its version, which also records the outcome.
    if (status.state === 'rendering' && status.version_id) { follow = status.version_id; continue; }
    follow = null;
    // c22: the slides changed while the layout was measured: measure what is there now.
    if (job.status === 'waiting_for_input' || job.error_code === 'INPUT_CHANGED') { progress('The slides changed; checking the layout again…'); continue; }
    if (job.status !== 'succeeded') return { ...status, state: 'failed', blocking: [{ code: job.error_code ?? 'JOB_FAILED', entity_id: null,
      message: 'The layout could not be measured. Try again in a moment.' }] };
  }
  throw new Error('The presentation kept changing while it was being packaged. Try again.');
}

/** c22: when the dialog opens, review the draft and start measuring its layout (no version is made). What blocks a file
 * shows before a format is chosen, and the download that follows skips the measuring wait. Never throws. */
export async function checkBeforeDownload(seriesId: string, signal: AbortSignal, options: { wait?: typeof waitForJob } = {}): Promise<PackageStatus['blocking'] | null> {
  const wait = options.wait ?? waitForJob;
  try {
    for (let round = 0; round < 3; round++) {
      const status = (await api<PackageStatus>(`/api/v1/presentation-series/${encodeURIComponent(seriesId)}/packages`, { method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `download-check-${crypto.randomUUID()}` }, body: JSON.stringify({ format: 'pdf', check_only: true }) })).data;
      if (status.state === 'blocked') return status.blocking;
      if (status.checked || !status.job_id) return null;
      await wait(status.job_id, signal, () => undefined);
    }
  } catch { /* a check is only a head start: the download itself reports every problem */ }
  return null;
}

/* Background downloads (2026-12-06): a download belongs to the page, not to the dialog. Closing the dialog leaves it
   running; the browser saves the file when it is ready and a toast says so. Reopening the dialog shows what is still running. */
export interface DownloadJob { key: string; scope: string; format: DownloadFormat; label: string; state: Phase; startedAt: number; finishedAt: number | null }
const jobs = new Map<string, DownloadJob>(); const listeners = new Set<() => void>(); const watchers = new Map<string, number>();
let snapshot: DownloadJob[] = []; const NONE: DownloadJob[] = [];
function emit() { snapshot = [...jobs.values()]; listeners.forEach(listener => listener()); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
const running = () => [...jobs.values()].some(job => job.state.kind === 'working');
function warnBeforeLeaving(event: BeforeUnloadEvent) { if (running()) { event.preventDefault(); event.returnValue = ''; } }
function watch(scope: string) { watchers.set(scope, (watchers.get(scope) ?? 0) + 1); return () => { const n = (watchers.get(scope) ?? 1) - 1; if (n > 0) watchers.set(scope, n); else watchers.delete(scope); }; }

/** What the toast says when a download finishes while nobody is looking at the dialog. */
function outcomeToast(job: DownloadJob): ToastInput {
  const state = job.state;
  if (state.kind === 'done') return { message: `${job.label} downloaded — ${state.filename} is in your browser's downloads.`, timeout: 8000 };
  if (state.kind === 'blocked') return { tone: 'error', timeout: 12000, message: `${job.label} could not be made: ${state.items[0]?.message ?? 'something on the slides needs fixing'}${state.items.length > 1 ? ` (+${state.items.length - 1} more)` : ''} These are marked on the slides.` };
  return { tone: 'error', timeout: 12000, message: `${job.label} download failed: ${state.kind === 'error' ? state.message : 'try again'}${state.kind === 'error' && state.maybeRunning ? ' It may still be running; trying again never renders twice.' : ''}` };
}

/** Start (or keep) one background download per lane and format. It is never cancelled by closing the dialog. */
export function startDownload(input: { scope: string; format: DownloadFormat; seriesId: string | null; ensureSeries: () => Promise<string | null>; notify: (toast: ToastInput) => void; onDownloaded: () => void }) {
  const key = `${input.scope}:${input.format}`;
  if (jobs.get(key)?.state.kind === 'working') return;
  const label = FORMATS.find(item => item.format === input.format)?.title ?? input.format;
  let job: DownloadJob = { key, scope: input.scope, format: input.format, label, state: { kind: 'working', label: 'Preparing…' }, startedAt: Date.now(), finishedAt: null };
  const update = (state: Phase, finished = false) => { job = { ...job, state, finishedAt: finished ? Date.now() : null }; jobs.set(key, job); emit(); };
  jobs.delete(key); jobs.set(key, job); emit();
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', warnBeforeLeaving);
  void (async () => {
    try {
      const id = input.seriesId ?? await input.ensureSeries();
      if (!id) { update({ kind: 'error', message: 'This presentation could not be prepared for download.', maybeRunning: false }, true); return; }
      const result = await packageAndDownload(id, input.format, new AbortController().signal, label => update({ kind: 'working', label }));
      if (result.state === 'blocked') update({ kind: 'blocked', items: result.blocking }, true);
      else if (result.state === 'failed') update({ kind: 'error', message: result.blocking[0]?.message ?? 'The presentation could not be packaged.', maybeRunning: false }, true);
      else { update({ kind: 'done', filename: result.download?.filename ?? '' }, true); input.onDownloaded(); }
    } catch (reason) {
      update({ kind: 'error', message: errorMessage(reason), maybeRunning: maybeStillRunning(reason) }, true);
    } finally {
      if (!running() && typeof window !== 'undefined') window.removeEventListener('beforeunload', warnBeforeLeaving);
      if (!watchers.has(input.scope)) input.notify(outcomeToast(job));
    }
  })();
}

/** The lane's downloads that are running, or that finished while this dialog was open. */
function useDownloads(scope: string, since: number) {
  const all = useSyncExternalStore(subscribe, () => snapshot, () => NONE);
  return useMemo(() => all.filter(job => job.scope === scope && (job.state.kind === 'working' || (job.finishedAt ?? 0) >= since)).sort((a, b) => a.startedAt - b.startedAt), [all, scope, since]);
}

function JobStatus({ job, named }: { job: DownloadJob; named: boolean }) {
  const name = named ? `${job.label} · ` : ''; const state = job.state;
  if (state.kind === 'working') return <p><span className="download-spinner" aria-hidden="true" /> {name}{state.label}</p>;
  if (state.kind === 'done') return <p><Icon name="check" /> {name}Downloaded {state.filename}.</p>;
  if (state.kind === 'blocked') return <div className="notice notice-error"><p><b>{name}Fix these first:</b></p><ul>{state.items.map((item, n) => <li key={`${item.code}:${n}`}>{item.message}</li>)}</ul>
    <p className="small">These are also marked on the slides.</p></div>;
  return <div className="notice notice-error"><p>{name}{state.message}</p>{state.maybeRunning && <p className="small">It may still be running. Try again: the same draft is never rendered twice.</p>}</div>;
}

/** Download (cycle 12): choose PDF, PowerPoint or Keynote; the current draft is packaged and saved as a file in the background. */
export function DownloadDialog({ scope, seriesId, title, ensureSeries, onClose, onDownloaded }: { scope: string; seriesId: string | null; title: string; ensureSeries: () => Promise<string | null>; onClose: () => void; onDownloaded: () => void }) {
  const notify = useToast(); const [openedAt] = useState(() => Date.now());
  useEffect(() => watch(scope), [scope]);
  const visible = useDownloads(scope, openedAt);
  const working = visible.filter(job => job.state.kind === 'working');
  const [check, setCheck] = useState<{ state: 'checking' } | { state: 'blocked'; items: PackageStatus['blocking'] } | { state: 'clear' } | null>(null);
  useEffect(() => {
    // Only when nothing for this lane is running already (a running download does the same work itself).
    if (!seriesId || running()) return;
    const abort = new AbortController(); setCheck({ state: 'checking' });
    void checkBeforeDownload(seriesId, abort.signal).then(items => { if (!abort.signal.aborted) setCheck(items?.length ? { state: 'blocked', items } : { state: 'clear' }); });
    return () => abort.abort();
  }, [seriesId]);
  const close = () => {
    if (working.length) notify({ message: `${working.map(job => job.label).join(' and ')} ${working.length > 1 ? 'keep' : 'keeps'} downloading in the background. You will be told when ${working.length > 1 ? 'they are' : 'it is'} ready.`, timeout: 6000 });
    onClose();
  };
  return <Modal title={`Download · ${title}`} description="Choose a format. The file shows the presentation as it is now." onClose={close}
    footer={<button type="button" className="button" onClick={close}>{visible.length && !working.length && visible.every(job => job.state.kind === 'done') ? 'Done' : 'Close'}</button>}>
    <div className="download-formats" role="group" aria-label="Format">
      {FORMATS.map(item => {
        const job = visible.find(entry => entry.format === item.format); const kind = job?.state.kind;
        const state = kind === 'working' ? 'working' : kind === 'done' ? 'done' : kind === 'blocked' || kind === 'error' ? 'problem' : undefined;
        return <button key={item.format} type="button" className={`download-format download-format-${item.format}`} data-state={state} disabled={state === 'working'}
          onClick={() => startDownload({ scope, format: item.format, seriesId, ensureSeries, notify, onDownloaded })}>
          <span className="download-format-title"><b>{item.title}</b><span className="download-format-description">{item.description}</span></span>
          <span className="download-format-logo" aria-hidden="true"><img src={item.logo} alt="" width={56} height={56} draggable={false} /></span>
          <span className="download-format-foot" aria-hidden="true"><span className="download-format-ext">{item.extension}</span>
            <span className="download-format-go">{state === 'working' ? <span className="download-spinner" /> : <Icon name={state === 'done' ? 'check' : 'download'} />}</span></span>
        </button>;
      })}
    </div>
    <div className="download-status" role="status" aria-live="polite">
      {check?.state === 'blocked' && !visible.length && <div className="notice notice-error download-blocked"><p><b>Fix these first, then download:</b></p>
        <ul>{check.items.map((item, n) => <li key={`${item.code}:${n}`}>{item.message}</li>)}</ul><p className="small">These are also marked on the slides.</p></div>}
      {visible.map(job => <JobStatus key={job.key} job={job} named={visible.length > 1} />)}
      {working.length > 0 && <p className="download-background-hint">You can close this window. The download keeps going and you will be told when it is ready.</p>}
    </div>
  </Modal>;
}
