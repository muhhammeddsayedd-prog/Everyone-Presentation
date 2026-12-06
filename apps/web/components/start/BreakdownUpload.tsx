'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, m as motion, useReducedMotion } from 'motion/react';
import type { Spec } from '@eps/domain';
import { ApiError, api } from '../api';
import { Icon } from '../Icon';
import { captureFileSource, documentFileMetadata, FileSourceError, runFileSource, uploadFileSource, type FileSourceRequest } from '../file-source-intake';
import { readSpecsProcessingJob } from '../specs-processing';
import type { ProcessingJob } from '../processing-view';
import { ease, seconds } from '../motion/presets';

/* The cast breakdown, upload only (owner 2026-12-06): drop the PDF, Word or text file and it uploads at once; a small
 * note then says to Process it; Process sends it for reading and one progress bar follows the reading to the end.
 * No paste box and no technical status text. Same checkpointed upload and specs submission as the Brief panel, so a
 * retry never uploads or submits twice. The bar follows the real job stage; it never claims done before the job is. */

type Phase =
  | { kind: 'loading' } | { kind: 'idle' } | { kind: 'uploading'; file: File; step: number }
  | { kind: 'uploaded'; file: File } | { kind: 'reading'; file: File | null; jobId: string; job: ProcessingJob | null; since: number }
  | { kind: 'done'; file: File | null } | { kind: 'failed'; file: File | null; message: string; canRetry: boolean };

const UPLOAD_STEPS = { reserving: 1, uploading: 2, verifying: 3, submitting: 3, accepted: 3 } as const;
const readable = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const kind = (name: string) => (/\.([a-z0-9]{1,5})$/iu.exec(name)?.[1] ?? 'doc').toUpperCase();

/** Where the bar stands for a job (0–100). Reading is the long part, so it moves with time inside its band and slows
 * as it nears the end of the band instead of jumping; a stage change moves it to the next band. */
export function readingProgress(job: ProcessingJob | null, elapsedMs: number): { value: number; label: string } {
  if (!job || job.status === 'queued' && job.stage === 'prepare_document') return { value: Math.min(12, 4 + elapsedMs / 4000), label: 'Starting' };
  if (job.status === 'succeeded') return { value: 100, label: 'Done' };
  const band = job.stage === 'prepare_document' ? [12, 28] : job.stage === 'extract_specs' ? [28, 90] : [90, 98];
  const expected = job.stage === 'extract_specs' ? 90_000 : 15_000;
  const share = 1 - Math.exp(-elapsedMs / expected);
  return { value: band[0] + (band[1] - band[0]) * share, label: job.stage === 'prepare_document' ? 'Opening the document' : job.stage === 'extract_specs' ? 'Reading roles and requirements' : 'Setting up the roles' };
}

export function BreakdownUpload({ workspaceId, canWrite, uploadPurposes, storageOrigin, onDone }: {
  workspaceId: string; canWrite: boolean; uploadPurposes: readonly string[]; storageOrigin?: string; onDone: () => void;
}) {
  const reduced = useReducedMotion() === true;
  const inputId = useId(); const input = useRef<HTMLInputElement>(null); const processButton = useRef<HTMLButtonElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [spec, setSpec] = useState<Spec | null>(null);
  const [dragging, setDragging] = useState(false);
  const [nudge, setNudge] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const request = useRef<FileSourceRequest | null>(null);
  const allowed = canWrite && uploadPurposes.includes('specs') && Boolean(storageOrigin);
  const ports = { storageOrigin: storageOrigin ?? '', json: api<unknown>, put: (url: string, init: RequestInit) => fetch(url, init) };

  // A breakdown already sent (a reload, or Back from the roles) carries on where it is.
  useEffect(() => {
    let live = true;
    api<Spec>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/specs`).then(result => {
      if (!live) return; setSpec(result.data);
      setPhase(result.data.processing_job_id ? { kind: 'reading', file: null, jobId: result.data.processing_job_id, job: null, since: Date.now() } : { kind: 'idle' });
    }).catch(() => { if (live) setPhase({ kind: 'failed', file: null, message: 'The breakdown could not be opened. Try again, or add the roles by hand.', canRetry: false }); });
    return () => { live = false; };
  }, [workspaceId]);

  // Follow the reading job until it ends. Polls every 2 s; the bar animates between reads.
  const jobId = phase.kind === 'reading' ? phase.jobId : null;
  const specId = spec?.id ?? null;
  useEffect(() => {
    if (!jobId || !specId) return;
    let live = true; let timer: ReturnType<typeof setTimeout> | undefined; let failures = 0;
    const read = async () => {
      try {
        const job = readSpecsProcessingJob((await api<unknown>(`/api/v1/jobs/${encodeURIComponent(jobId)}`)).data, { workspaceId, specId, jobId });
        if (!live) return; failures = 0;
        if (job.status === 'succeeded') { setPhase(current => ({ kind: 'done', file: current.kind === 'reading' ? current.file : null })); return; }
        if (job.status === 'failed' || job.status === 'cancelled' || job.status === 'waiting_for_input') {
          setPhase(current => ({ kind: 'failed', file: current.kind === 'reading' ? current.file : null, canRetry: true,
            message: job.status === 'cancelled' ? 'The reading was cancelled.' : 'The breakdown could not be read this time.' })); return;
        }
        // A stage change restarts the time inside that stage's band.
        setPhase(current => current.kind !== 'reading' ? current : { ...current, job, since: current.job?.stage === job.stage && current.job?.status === job.status ? current.since : Date.now() });
      } catch { failures += 1; if (failures >= 5 && live) { setPhase(current => ({ kind: 'failed', file: current.kind === 'reading' ? current.file : null, canRetry: false, message: 'The reading status could not be checked. Reload the page to see it.' })); return; } }
      if (live) timer = setTimeout(() => { void read(); }, 2000);
    };
    void read();
    return () => { live = false; clearTimeout(timer); };
  }, [jobId, specId, workspaceId]);
  const ticking = phase.kind === 'reading' || phase.kind === 'uploading';
  useEffect(() => { if (!ticking) return; const timer = setInterval(() => setNow(Date.now()), reduced ? 1000 : 250); return () => clearInterval(timer); }, [ticking, reduced]);
  // Finished: a short beat on the full bar, then the roles.
  useEffect(() => { if (phase.kind !== 'done') return; const timer = setTimeout(onDone, reduced ? 300 : 1200); return () => clearTimeout(timer); }, [phase.kind, onDone, reduced]);
  useEffect(() => { if (!nudge) return; const timer = setTimeout(() => setNudge(false), 6000); return () => clearTimeout(timer); }, [nudge]);

  async function choose(file: File) {
    if (!allowed || !spec || phase.kind === 'uploading' || phase.kind === 'reading') return;
    try { documentFileMetadata(file); }
    catch (reason) { setPhase({ kind: 'failed', file: null, canRetry: false, message: reason instanceof FileSourceError ? reason.message : 'Choose a PDF, Word (DOCX) or text file.' }); return; }
    setPhase({ kind: 'uploading', file, step: 0 }); setNudge(false);
    try {
      request.current = await captureFileSource(spec, file, () => crypto.randomUUID());
      await uploadFileSource(request.current, ports, AbortSignal.timeout(120_000), step => setPhase(current => current.kind === 'uploading' ? { ...current, step: UPLOAD_STEPS[step] } : current));
      setPhase({ kind: 'uploaded', file }); setNudge(true);
    } catch (reason) {
      request.current = null;
      setPhase({ kind: 'failed', file, canRetry: false, message: reason instanceof FileSourceError ? reason.message : 'The upload did not finish. Check your connection and drop the file again.' });
    }
  }
  async function process() {
    if (phase.kind !== 'uploaded' || !request.current) return;
    const file = phase.file; setNudge(false);
    setPhase({ kind: 'reading', file, jobId: '', job: null, since: Date.now() });
    try {
      const accepted = await runFileSource(request.current, ports, AbortSignal.timeout(60_000));
      setPhase({ kind: 'reading', file, jobId: accepted.job_id, job: null, since: Date.now() });
    } catch (reason) {
      setPhase({ kind: 'failed', file, canRetry: false, message: reason instanceof ApiError && reason.code === 'DOCUMENT_VISION_REQUIRED'
        ? 'This PDF has no readable text (it looks scanned). Use a text PDF or a Word file.' : 'The breakdown could not be sent for reading. Drop the file again to retry.' });
    }
  }
  async function retry() {
    if (phase.kind !== 'failed' || !spec) return;
    // Reading again submits the same saved original, so nothing is uploaded twice.
    const fresh = (await api<Spec>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/specs`).catch(() => null))?.data ?? spec;
    setSpec(fresh);
    if (!fresh.source_asset_id) { setPhase({ kind: 'idle' }); return; }
    setPhase({ kind: 'reading', file: phase.file, jobId: '', job: null, since: Date.now() });
    try {
      const result = await api<{ job_id: string }>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/specs`,
        { method: 'POST', body: JSON.stringify({ source_asset_id: fresh.source_asset_id, row_version: fresh.row_version }), headers: { 'Idempotency-Key': crypto.randomUUID() } });
      setPhase({ kind: 'reading', file: phase.file, jobId: result.data.job_id, job: null, since: Date.now() });
    } catch { setPhase({ kind: 'failed', file: phase.file, canRetry: false, message: 'The breakdown could not be sent again. Drop the file again, or add the roles by hand.' }); }
  }

  const file = 'file' in phase ? phase.file : null;
  const progress = phase.kind === 'reading' ? readingProgress(phase.job, now - phase.since) : phase.kind === 'done' ? { value: 100, label: 'Done' } : null;
  const stalled = phase.kind === 'reading' && phase.job?.status === 'queued' && now - phase.since > 45_000;
  const busy = phase.kind === 'uploading' || phase.kind === 'reading' || phase.kind === 'loading';

  if (!allowed) return <div className="bu bu-off" role="note"><Icon name="lock" /><p>Uploading a breakdown isn’t available with your access. Add the roles by hand instead.</p></div>;
  return <div className="bu" data-phase={phase.kind}>
    <input ref={input} id={inputId} className="sr-only" type="file" tabIndex={-1} accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
      onChange={event => { const picked = event.target.files?.[0]; event.target.value = ''; if (picked) void choose(picked); }} />
    {/* The drop stage: the whole card picks or receives the file. */}
    <button type="button" className="bu-stage" data-dragging={dragging || undefined} disabled={busy || phase.kind === 'done'}
      aria-label={file ? `Replace ${file.name}` : 'Choose the cast breakdown file'} onClick={() => input.current?.click()}
      onDragOver={event => { if (busy) return; event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
      onDrop={event => { event.preventDefault(); setDragging(false); const dropped = event.dataTransfer.files?.[0]; if (dropped) void choose(dropped); }}>
      <span className="bu-sheets" aria-hidden="true">
        {file ? <span className="bu-sheet bu-sheet-file" data-ready={phase.kind !== 'uploading' || undefined}><b>{kind(file.name)}</b><i /><i /><i /><i /></span>
          : <><span className="bu-sheet" data-i="0"><b>PDF</b><i /><i /><i /></span><span className="bu-sheet" data-i="1"><b>DOCX</b><i /><i /><i /></span><span className="bu-sheet" data-i="2"><b>TXT</b><i /><i /><i /></span></>}
      </span>
      <span className="bu-copy">
        {file ? <><strong dir="auto">{file.name}</strong><small>{readable(file.size)}{phase.kind === 'uploaded' ? ' · uploaded' : phase.kind === 'uploading' ? ' · uploading…' : ''}</small></>
          : phase.kind === 'loading' ? <strong>Opening…</strong>
            : <><strong>{dragging ? 'Drop it here' : 'Drop the cast breakdown'}</strong><small>or click to choose · PDF, Word or text, up to 20 MB</small></>}
      </span>
      {!busy && phase.kind !== 'done' && <span className="bu-pick"><Icon name="upload" />{file ? 'Replace file' : 'Choose file'}</span>}
    </button>

    {phase.kind === 'uploading' && <div className="bu-bar" role="progressbar" aria-label="Uploading" aria-valuemin={0} aria-valuemax={3} aria-valuenow={phase.step}>
      <span className="bu-bar-fill bu-bar-indeterminate" style={{ width: `${18 + phase.step * 27}%` }} /></div>}

    <AnimatePresence>
      {(phase.kind === 'reading' || phase.kind === 'done') && progress && <motion.div key="reading" className="bu-read" initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: seconds.base, ease: ease.standard }}>
        <div className="bu-read-head"><span className="bu-read-label" aria-live="polite">{phase.kind === 'done' ? 'Breakdown read' : progress.label}</span>
          <span className="bu-read-value">{Math.round(progress.value)}%</span></div>
        <div className="bu-bar bu-bar-big" role="progressbar" aria-label="Reading the breakdown" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.value)}>
          <span className="bu-bar-fill" data-done={phase.kind === 'done' || undefined} style={{ width: `${progress.value}%` }} /></div>
        {stalled && <p className="bu-hint">The reading service is busy. Your breakdown is next in line.</p>}
      </motion.div>}
    </AnimatePresence>

    {phase.kind === 'failed' && <div className="bu-failed" role="alert"><Icon name="alert" /><p>{phase.message}</p>
      {phase.canRetry && <button type="button" className="button button-small" onClick={() => void retry()}>Read it again</button>}</div>}

    {phase.kind !== 'reading' && phase.kind !== 'done' && <div className="bu-actions">
      <div className="bu-process-wrap">
        <AnimatePresence>
          {nudge && phase.kind === 'uploaded' && <motion.div key="nudge" className="bu-nudge" role="status" initial={reduced ? false : { opacity: 0, y: 10, scale: .96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: seconds.base, ease: ease.enter }}>
            <span className="bu-nudge-icon" aria-hidden="true"><Icon name="check" /></span>
            <span><strong>Uploaded.</strong> Now press <b>Process</b> to read it.</span>
            <button type="button" className="bu-nudge-close" aria-label="Dismiss" onClick={() => setNudge(false)}><Icon name="close" /></button>
          </motion.div>}
        </AnimatePresence>
        <button ref={processButton} type="button" className="button button-primary bu-process" data-ready={phase.kind === 'uploaded' || undefined}
          disabled={phase.kind !== 'uploaded'} onClick={() => void process()}>
          Process<Icon name="sparkle" /></button>
      </div>
    </div>}
  </div>;
}
