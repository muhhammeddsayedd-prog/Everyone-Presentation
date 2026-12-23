'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, m as motion, useReducedMotion } from 'motion/react';
import type { Role, Spec, SpecApplyMode } from '@eps/domain';
import { ApiError, api, mutation } from '../api';
import { Icon } from '../Icon';
import { useEmbedded } from '../embedded';
import { Modal } from '../ui/Overlay';
import { captureFileSource, chooseApplyMode, documentFileMetadata, FileSourceError, runFileSource, uploadFileSource, type FileSourceRequest } from '../file-source-intake';
import { readSpecsProcessingJob } from '../specs-processing';
import { ease, seconds } from '../motion/presets';
import { breakdownSummary, type TrackedTask } from '../jobs/job-progress';
import { registerJobResult, useJobCenter, useTrackedTask } from '../jobs/JobCenter';

/* The cast breakdown (package B, 2026-12-07). Drop the file and it uploads in the app, not in this screen, so leaving
 * the page does not stop it. Once uploaded, "Process this breakdown?" shows the file (first page, name, size) and asks
 * before anything is read. "Not now" leaves it uploaded with a Not processed chip that asks again. Process sends it for
 * reading; the bar here and the bell follow the same job, so the person can keep working elsewhere and come back.
 * Same checkpointed upload and specs submission as before, so a retry never uploads or submits twice. */

type Phase =
  | { kind: 'loading' } | { kind: 'idle' } | { kind: 'uploading'; file: File }
  | { kind: 'uploaded'; file: File } | { kind: 'reading'; file: File | null; jobId: string | null }
  | { kind: 'done' } | { kind: 'failed'; file: File | null; message: string; canRetry: boolean };
/** Roles and people already in the project, so the question can say what each choice does. */
type Existing = { roles: number; cast: number; known: boolean };
type Choice = 'add' | 'replace_all';

const readable = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const kind = (name: string) => (/\.([a-z0-9]{1,5})$/iu.exec(name)?.[1] ?? 'doc').toUpperCase();
const UPLOAD_PERCENT = { reserving: 8, uploading: 30, verifying: 85, submitting: 95, accepted: 100 } as const;
const uploadKey = (workspaceId: string) => `breakdown:${workspaceId}`;

// The finished line for every breakdown reading, wherever it was started.
registerJobResult('specs_extract', async (task: TrackedTask) => {
  if (!task.workspaceId) return null;
  const roles = await api<Role[]>(`/api/v1/workspaces/${encodeURIComponent(task.workspaceId)}/roles?limit=25`);
  const open = roles.data.reduce((sum, role) => sum + role.clarifications.filter(item => !item.resolved).length, 0);
  return breakdownSummary(roles.data.length, open, Boolean(roles.page?.next_cursor));
});

export function BreakdownUpload({ workspaceId, canWrite, uploadPurposes, storageOrigin, projectName, projectHref, onDone }: {
  workspaceId: string; canWrite: boolean; uploadPurposes: readonly string[]; storageOrigin?: string;
  projectName?: string | null; projectHref?: string | null; onDone: () => void;
}) {
  const reduced = useReducedMotion() === true;
  const center = useJobCenter();
  const inputId = useId(); const input = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [spec, setSpec] = useState<Spec | null>(null);
  const [dragging, setDragging] = useState(false);
  const [asking, setAsking] = useState(false);
  const [existing, setExisting] = useState<Existing | null>(null);
  const [choice, setChoice] = useState<Choice>('add');
  // The choice the last reading was sent with, so Read it again repeats it.
  const sentMode = useRef<SpecApplyMode | null>(null);
  const request = useRef<FileSourceRequest | null>(null);
  const allowed = canWrite && uploadPurposes.includes('specs') && Boolean(storageOrigin);
  const ports = { storageOrigin: storageOrigin ?? '', json: api<unknown>, put: (url: string, init: RequestInit) => fetch(url, init) };
  const key = uploadKey(workspaceId);
  const uploadTask = useTrackedTask(`upload:${key}`);
  const readingTask = useTrackedTask(phase.kind === 'reading' ? phase.jobId : null);
  const meta = { projectName: projectName ?? null, href: projectHref ?? null, workspaceId };

  // Where this breakdown stands: an upload still running or waiting in the app, a reading under way, or nothing yet.
  useEffect(() => {
    let live = true;
    api<Spec>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/specs`).then(async result => {
      if (!live) return; setSpec(result.data);
      const run = center.upload(key);
      if (run?.status === 'running') {
        setPhase({ kind: 'uploading', file: run.file ?? new File([], 'Breakdown') });
        void run.promise.then(() => { if (live) adoptUpload(); }, () => undefined); return;
      }
      if (run?.status === 'done' && adoptUpload()) return;
      const jobId = result.data.processing_job_id;
      if (!jobId) { setPhase({ kind: 'idle' }); return; }
      // An earlier reading: follow it in the app if it is still going; a finished one moves on as before.
      try {
        const job = readSpecsProcessingJob((await api<unknown>(`/api/v1/jobs/${encodeURIComponent(jobId)}`)).data, { workspaceId, specId: result.data.id, jobId });
        if (!live) return;
        if (job.status === 'succeeded') setPhase({ kind: 'done' });
        else if (job.status === 'failed' || job.status === 'cancelled' || job.status === 'waiting_for_input')
          setPhase({ kind: 'failed', file: null, canRetry: true, message: job.status === 'cancelled' ? 'The reading was cancelled.' : 'The breakdown could not be read this time.' });
        else { center.trackJob({ jobId, jobKind: 'specs_extract', title: 'Breakdown', ...meta }); setPhase({ kind: 'reading', file: null, jobId }); }
      } catch { if (live) setPhase({ kind: 'failed', file: null, canRetry: false, message: 'The reading status could not be checked. Reload the page to see it.' }); }
    }).catch(() => { if (live) setPhase({ kind: 'failed', file: null, message: 'The breakdown could not be opened. Try again, or add the roles by hand.', canRetry: false }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  /** Picks up an upload finished in the app (possibly while this screen was closed). */
  function adoptUpload(): boolean {
    const run = center.upload(key);
    const saved = run?.status === 'done' ? run.result as FileSourceRequest | undefined : undefined;
    if (!saved || saved.accepted) return false;
    request.current = saved; setPhase({ kind: 'uploaded', file: saved.file });
    return true;
  }

  // The reading, as the app follows it: a finished job moves this screen on (adjusted during render, not in an effect).
  if (phase.kind === 'reading' && readingTask && readingTask.state !== 'active') {
    setPhase(readingTask.state === 'succeeded' ? { kind: 'done' } : { kind: 'failed', file: phase.file, canRetry: readingTask.state === 'failed' || readingTask.state === 'cancelled',
      message: readingTask.state === 'cancelled' ? 'The reading was cancelled.' : 'The breakdown could not be read this time. The bell shows why.' });
  }
  // Finished: a short beat on the full bar, then the roles.
  useEffect(() => { if (phase.kind !== 'done') return; const timer = setTimeout(onDone, reduced ? 300 : 1200); return () => clearTimeout(timer); }, [phase.kind, onDone, reduced]);

  async function choose(file: File) {
    if (!allowed || !spec || phase.kind === 'uploading' || phase.kind === 'reading') return;
    try { documentFileMetadata(file); }
    catch (reason) { setPhase({ kind: 'failed', file: null, canRetry: false, message: reason instanceof FileSourceError ? reason.message : 'Choose a PDF, Word (DOCX) or text file.' }); return; }
    setPhase({ kind: 'uploading', file }); setAsking(false);
    try {
      const promise = center.runUpload({ key, title: 'Breakdown upload', file, fileName: file.name, ...meta }, async report => {
        const captured = await captureFileSource(spec, file, () => crypto.randomUUID());
        report({ percent: 4, step: 'Uploading' });
        await uploadFileSource(captured, ports, AbortSignal.timeout(120_000), step => report({ percent: UPLOAD_PERCENT[step], step: step === 'verifying' ? 'Checking the file' : 'Uploading' }));
        return captured;
      }, {
        success: () => 'Uploaded. Not processed yet: open the project to process it.',
        failure: reason => reason instanceof FileSourceError ? reason.message : 'The upload did not finish. Drop the file again.',
      });
      request.current = await promise;
      setPhase({ kind: 'uploaded', file }); void openQuestion();
    } catch (reason) {
      request.current = null;
      setPhase({ kind: 'failed', file, canRetry: false, message: reason instanceof FileSourceError ? reason.message : 'The upload did not finish. Check your connection and drop the file again.' });
    }
  }

  /** Opens "Process this breakdown?", first checking whether there are roles a reading would replace. */
  async function openQuestion() {
    setAsking(true); setExisting(null);
    try {
      const [roles, summary] = await Promise.all([
        api<Role[]>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/roles?limit=25`),
        api<{ assignment_count: { shortlist: number; selection: number; final: number | null } }>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/summary`).catch(() => null),
      ]);
      const counts = summary?.data.assignment_count;
      // Every lane is a subset of everyone cast, so the largest count is the number of people on roles.
      setExisting({ roles: roles.data.length, known: !roles.page?.next_cursor, cast: counts ? Math.max(counts.shortlist, counts.selection, counts.final ?? 0) : 0 });
      setChoice('add');
    } catch { setExisting({ roles: 0, cast: 0, known: false }); }
  }

  async function process() {
    if (phase.kind !== 'uploaded' || !request.current) return;
    const file = phase.file; setAsking(false);
    // No roles yet: nothing to add to or replace, so the plain reading is sent.
    const mode: SpecApplyMode | null = existing && existing.roles > 0 ? choice : null;
    chooseApplyMode(request.current, mode, () => crypto.randomUUID()); sentMode.current = mode;
    setPhase({ kind: 'reading', file, jobId: null });
    try {
      const accepted = await runFileSource(request.current, ports, AbortSignal.timeout(60_000));
      center.trackJob({ jobId: accepted.job_id, jobKind: 'specs_extract', title: 'Breakdown', fileName: file.name, ...meta });
      center.dismiss(`upload:${key}`);
      setPhase({ kind: 'reading', file, jobId: accepted.job_id });
    } catch (reason) {
      setPhase({ kind: 'failed', file, canRetry: false, message: reason instanceof ApiError && reason.code === 'DOCUMENT_VISION_REQUIRED'
        ? 'This PDF has no readable text (it looks scanned). Use a text PDF or a Word file.'
        : reason instanceof ApiError && reason.status === 409 ? 'The roles changed while this was open. Drop the file again to read it against the current roles.'
          : 'The breakdown could not be sent for reading. Drop the file again to retry.' });
    }
  }
  async function retry() {
    if (phase.kind !== 'failed' || !spec) return;
    // Reading again submits the same saved original, so nothing is uploaded twice.
    const fresh = (await api<Spec>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/specs`).catch(() => null))?.data ?? spec;
    setSpec(fresh);
    if (!fresh.source_asset_id) { setPhase({ kind: 'idle' }); return; }
    const file = phase.file;
    setPhase({ kind: 'reading', file, jobId: null });
    try {
      const result = await api<{ job_id: string }>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/specs`, mutation('POST', { source_asset_id: fresh.source_asset_id, row_version: fresh.row_version, ...(sentMode.current ? { apply_mode: sentMode.current } : {}) }));
      center.trackJob({ jobId: result.data.job_id, jobKind: 'specs_extract', title: 'Breakdown', fileName: file?.name ?? null, ...meta });
      setPhase({ kind: 'reading', file, jobId: result.data.job_id });
    } catch { setPhase({ kind: 'failed', file, canRetry: false, message: 'The breakdown could not be sent again. Drop the file again, or add the roles by hand.' }); }
  }

  const file = 'file' in phase ? phase.file : null;
  const progress = phase.kind === 'reading' ? { value: readingTask?.percent ?? null, label: readingTask?.step ?? 'Sending for reading' }
    : phase.kind === 'done' ? { value: 100, label: 'Done' } : null;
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

    {phase.kind === 'uploading' && <div className="bu-bar" role="progressbar" aria-label="Uploading" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(uploadTask?.percent ?? 0)}>
      <span className="bu-bar-fill" style={{ width: `${uploadTask?.percent ?? 4}%` }} /></div>}
    {phase.kind === 'uploading' && <p className="bu-hint">You can leave this page. The upload carries on, and the bell shows when it is done.</p>}

    {phase.kind === 'uploaded' && !asking && <div className="bd-pending">
      <span className="bd-chip">Not processed</span>
      <button type="button" className="button button-primary" onClick={() => void openQuestion()}>Process<Icon name="sparkle" /></button>
    </div>}

    <AnimatePresence>
      {(phase.kind === 'reading' || phase.kind === 'done') && progress && <motion.div key="reading" className="bu-read" initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: seconds.base, ease: ease.standard }}>
        <div className="bu-read-head"><span className="bu-read-label" aria-live="polite">{phase.kind === 'done' ? 'Breakdown read' : progress.label}</span>
          {progress.value !== null && <span className="bu-read-value">{Math.round(progress.value)}%</span>}</div>
        <div className="bu-bar bu-bar-big" role="progressbar" aria-label="Reading the breakdown" aria-valuemin={0} aria-valuemax={100} {...(progress.value === null ? {} : { 'aria-valuenow': Math.round(progress.value) })}>
          <span className={`bu-bar-fill${progress.value === null ? ' bu-bar-indeterminate' : ''}`} data-done={phase.kind === 'done' || undefined} style={{ width: `${progress.value ?? 12}%` }} /></div>
        {phase.kind === 'reading' && <p className="bu-hint">You can keep working elsewhere. The bell shows the progress and tells you when the roles are ready.</p>}
      </motion.div>}
    </AnimatePresence>

    {phase.kind === 'failed' && <div className="bu-failed" role="alert"><Icon name="alert" /><p>{phase.message}</p>
      {phase.canRetry && <button type="button" className="button button-small" onClick={() => void retry()}>Read it again</button>}</div>}

    {asking && phase.kind === 'uploaded' && <ProcessQuestion file={phase.file} existing={existing} choice={choice} onChoice={setChoice}
      onProcess={() => void process()} onLater={() => setAsking(false)} />}
  </div>;
}

/** "Process this breakdown?": the file as it was uploaded, and what reading it will do. With roles already in the
 * project it asks whether to add this file's roles or replace them (m69b); nothing is deleted either way. */
function ProcessQuestion({ file, existing, choice, onChoice, onProcess, onLater }: { file: File; existing: Existing | null; choice: Choice;
  onChoice: (choice: Choice) => void; onProcess: () => void; onLater: () => void }) {
  const process = useRef<HTMLButtonElement>(null);
  const roles = existing?.roles ?? 0; const cast = existing?.cast ?? 0;
  const count = (value: number, one: string, many: string, more = false) => `${value}${more ? '+' : ''} ${value === 1 && !more ? one : many}`;
  const roleText = count(roles, 'role', 'roles', existing ? !existing.known : false);
  const action = roles === 0 ? 'Process' : choice === 'add' ? 'Add the roles' : cast ? 'Replace roles and cast' : 'Replace the roles';
  return <Modal title="Process this breakdown?" onClose={onLater} initialFocus={process}
    footer={<><button type="button" className="button" onClick={onLater}>Not now</button>
      <button ref={process} type="button" className={`button ${roles && choice === 'replace_all' && cast ? 'button-danger' : 'button-primary'}`} disabled={!existing} onClick={onProcess}>
        {action}<Icon name="sparkle" /></button></>}>
    <div className="bd-file"><FilePreview file={file} />
      <div className="bd-meta"><strong dir="auto">{file.name}</strong><span>{kind(file.name)} · {readable(file.size)}</span><span>Uploaded</span></div></div>
    {!existing ? <p className="bd-note" aria-live="polite">Checking the current roles…</p>
      : roles === 0 ? <p className="bd-note">The file is read into roles, headcounts and requirements. Nothing is invented, and you check everything next. You can leave the page while it reads.</p>
        : <fieldset className="bd-choices">
          <legend>This project already has {roleText}{cast ? ` and ${count(cast, 'person', 'people')} cast` : ''}.</legend>
          <label className="bd-choice"><input type="radio" name="bd-apply" value="add" checked={choice === 'add'} onChange={() => onChoice('add')} />
            <span><strong>Add as new roles</strong><small>Keeps the current roles{cast ? ' and everyone cast' : ''}. The roles in this file are added after them.</small></span></label>
          <label className="bd-choice"><input type="radio" name="bd-apply" value="replace_all" checked={choice === 'replace_all'} onChange={() => onChoice('replace_all')} />
            <span><strong>Replace the roles</strong><small>{cast
              ? `Takes ${count(cast, 'person', 'people')} off their roles, then replaces the ${roleText} with this file's roles. The people stay in the project, and nothing is deleted.`
              : `Replaces the ${roleText} with this file's roles. The current ones are archived, not deleted.`}</small></span></label>
        </fieldset>}
  </Modal>;
}

/** The first page for a PDF, the first lines for text, a document mark for Word. Local only; nothing is fetched. */
function FilePreview({ file }: { file: File }) {
  const type = kind(file.name);
  // c23: inside Kylon's sandboxed window the browser refuses to show a PDF in a frame, so the document mark is shown.
  const embedded = useEmbedded();
  const [text, setText] = useState<string | null>(null);
  // The PDF is shown from a local object URL made and released with the frame itself.
  const frame = useCallback((node: HTMLIFrameElement | null) => {
    if (!node) return undefined;
    const objectUrl = URL.createObjectURL(file); node.src = `${objectUrl}#page=1&toolbar=0&navpanes=0&view=Fit`;
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  useEffect(() => {
    if (type !== 'TXT') return undefined;
    let live = true; void file.slice(0, 1200).text().then(value => { if (live) setText(value); }).catch(() => undefined);
    return () => { live = false; };
  }, [file, type]);
  return <span className="bd-preview paper-surface" aria-hidden="true">
    {type === 'PDF' && !embedded ? <iframe ref={frame} title="First page" tabIndex={-1} />
      : text !== null ? <span className="bd-preview-text" dir="auto">{text.split(/\r?\n/u).slice(0, 40).map((line, index) => <span key={index}>{line}</span>)}</span>
        : <span className="bd-preview-doc"><Icon name="file" />{type}</span>}
  </span>;
}
