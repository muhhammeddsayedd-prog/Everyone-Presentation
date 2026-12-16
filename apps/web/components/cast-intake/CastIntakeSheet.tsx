'use client';

import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { CastIntakeCheckResult, CastIntakePeopleRow, CastIntakeStartRow } from '../../../../packages/domain/src/cast-intake';
import { api, errorMessage, type Actor } from '../api';
import { ErrorNotice } from '../Feedback';
import { Icon } from '../Icon';
import { useJobCenter } from '../jobs/JobCenter';
import { SideSheet, type SheetPlace } from '../slide-editor/SideSheet';
import { commonFolder, filesFromDrop, filesFromList, type PickedFile } from '../../lib/cast-intake/folder';
import { fingerprintFiles, type Fingerprint } from '../../lib/cast-intake/fingerprint';
import { batchIdFor, buildPlan, defaultDecisions, defaultLabels, newPersonName, type IntakePlan } from '../../lib/cast-intake/plan';
import { runIntake, type ItemStatus } from '../../lib/cast-intake/runner';

/** The most files one check takes; larger folders are split. */
const MAX_FILES = 5000;
const TAPE_MAX_MS = 30 * 60 * 1000;
type Phase =
  | { step: 'choose' }
  | { step: 'reading'; done: number; total: number }
  | { step: 'checking' }
  | { step: 'checked' }
  | { step: 'sending' }
  | { step: 'paused' }
  | { step: 'finished' };
const SKIP_REASON: Record<string, string> = { several_names: 'Several people in one file', no_name: 'Loose photos with no name' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Bring in cast" (c18, automatic since 2026-12-16): drop a folder; it is checked against the library and only new
 * people, tapes and photos upload, with no one sorting anything. When the check is unsure who someone is, they are made
 * new and linked to the likely profiles as probable duplicates (Merge / Different person in the library). Nothing is
 * sent before the check except paths, sizes and fingerprints. */
export function CastIntakeSheet({ actor, workspaceId, storageOrigin, onClose, onFinished, place }: {
  actor: Actor; workspaceId: string | null; storageOrigin?: string; onClose: () => void; onFinished?: () => void; place?: SheetPlace;
}) {
  const center = useJobCenter();
  const [phase, setPhase] = useState<Phase>({ step: 'choose' });
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<PickedFile[]>([]);
  const [result, setResult] = useState<CastIntakeCheckResult | null>(null);
  const [statuses, setStatuses] = useState<Record<string, ItemStatus>>({});
  const [started, setStarted] = useState<CastIntakeStartRow[]>([]);
  const [dragging, setDragging] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const run = useRef<{ plan: IntakePlan; fingerprints: Fingerprint[]; files: Map<string, File>; tooLong: number } | null>(null);
  const folderInput = useRef<HTMLInputElement>(null); const filesInput = useRef<HTMLInputElement>(null);
  useEffect(() => { folderInput.current?.setAttribute('webkitdirectory', ''); }, []);
  useEffect(() => () => abort.current?.abort(), []);

  const canUpload = Boolean(workspaceId && storageOrigin && actor.capabilities?.includes('cast.upload'));

  async function take(list: PickedFile[]) {
    setError('');
    if (!list.length) { setError('No files were found in what you chose.'); return; }
    if (list.length > MAX_FILES) { setError(`This folder has ${list.length} files. Bring in at most ${MAX_FILES} at a time: choose its sub-folders one by one.`); return; }
    const controller = new AbortController(); abort.current = controller;
    setPicked(list); setStatuses({}); setStarted([]); setPhase({ step: 'reading', done: 0, total: list.length });
    try {
      const prints = await fingerprintFiles(list, (done, total) => setPhase({ step: 'reading', done, total }), 4, controller.signal);
      setPhase({ step: 'checking' });
      const checked = (await api<CastIntakeCheckResult>('/api/v1/cast-intake/check', { method: 'POST', signal: controller.signal,
        body: JSON.stringify({ files: prints, ...(workspaceId ? { workspace_id: workspaceId } : {}) }) })).data;
      const tooLong = new Set(prints.filter(f => (f.duration_ms ?? 0) > TAPE_MAX_MS).map(f => f.path));
      const plan = buildPlan(checked, defaultDecisions(checked), defaultLabels(checked), { tooLong });
      run.current = { plan, fingerprints: prints, files: new Map(list.map(p => [p.path, p.file])), tooLong: tooLong.size };
      setResult(checked);
      if (canUpload && plan.people.length) await send(controller);
      else setPhase({ step: 'checked' });
    } catch (e) { if (!controller.signal.aborted) { setError(errorMessage(e)); setPhase({ step: 'choose' }); } }
  }
  async function drop(event: DragEvent) {
    event.preventDefault(); setDragging(false);
    try { await take(await filesFromDrop(event.dataTransfer.items)); } catch (e) { setError(errorMessage(e)); }
  }
  /** Start (or resume: the same folder gives the same batch, and finished steps are not repeated), then upload. */
  async function send(controller = new AbortController()) {
    const current = run.current;
    if (!current || !workspaceId || !storageOrigin) return;
    setError(''); abort.current = controller; setPhase({ step: 'sending' });
    try {
      const { plan, fingerprints, files } = current;
      const batchId = await batchIdFor(actor.id, workspaceId, fingerprints.map(f => ({ path: f.path, size: f.size })));
      const digests = new Map(fingerprints.filter(f => f.sha256).map(f => [f.path, f.sha256!]));
      const photoHashes = new Map(fingerprints.filter(f => f.perceptual_hash).map(f => [f.path, f.perceptual_hash!]));
      await runIntake(plan, { batchId, workspaceId, storageOrigin, files, digests, photoHashes, signal: controller.signal,
        onStatus: status => setStatuses(state => ({ ...state, [status.path]: status })),
        onStarted: rows => setStarted(rows),
        onTapeQueued: (jobId, fileName) => center.trackJob({ jobId, jobKind: 'candidate_scan', title: 'Processing tape', fileName }) });
      if (controller.signal.aborted) setPhase({ step: 'paused' });
      else { setPhase({ step: 'finished' }); onFinished?.(); }
    } catch (e) { if (controller.signal.aborted) setPhase({ step: 'paused' }); else { setError(errorMessage(e)); setPhase({ step: 'paused' }); } }
  }

  const counts = result?.counts; const folder = commonFolder(picked);
  const plan = run.current?.plan;
  const tooLongCount = run.current?.tooLong ?? 0;
  const statusList = Object.values(statuses);
  const sentDone = statusList.filter(s => s.state === 'done' || s.state === 'already').length;
  const failed = statusList.filter(s => s.state === 'failed' || s.state === 'blocked');
  const maybe = useMemo(() => (result?.people ?? []).filter(row => row.verdict === 'new' && row.maybe_same.length), [result]);
  const skippedPeople = useMemo(() => (result?.people ?? []).filter(row => row.verdict === 'skip'), [result]);

  const footer = phase.step === 'sending' ? <div className="button-row cast-intake-foot"><span className="small">{sentDone} of {plural(statusList.length, 'file')} sent</span><button className="button" onClick={() => abort.current?.abort()}>Pause</button></div>
    : phase.step === 'paused' ? <div className="button-row cast-intake-foot"><span className="small">Paused. Nothing already sent is sent again.</span><button className="button button-primary" onClick={() => void send()}><Icon name="upload" /> Continue</button></div>
    : phase.step === 'finished' ? <div className="button-row cast-intake-foot"><span className="small">{failed.length ? `${plural(failed.length, 'file')} not sent — drop the same folder again to retry them.` : 'Everything new is uploading into the library. Tapes appear when they are processed.'}</span><button className="button button-primary" onClick={onClose}>Done</button></div>
    : phase.step === 'checked' ? <div className="button-row cast-intake-foot"><span className="small">{!plan?.people.length ? 'Nothing new to bring in.' : workspaceId ? 'Your account cannot upload cast material.' : 'Open a project to bring these people in: in the library this shows who is new and who is already here.'}</span><button className="button button-primary" onClick={onClose}>Done</button></div>
    : undefined;

  return <SideSheet mode="Cast" icon="user-plus" title="Bring in cast" description="Drop a casting folder. Only new people, tapes and photos are uploaded." descriptionTip onClose={() => { abort.current?.abort(); onClose(); }} footer={footer} place={place}>
    <div className="cast-intake stack-lg">
      {error && <ErrorNotice message={error} />}
      {phase.step === 'choose' && <div className={`cast-intake-drop${dragging ? ' is-dragging' : ''}`} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => void drop(event)}>
        <Icon name="upload" />
        <p><strong>Drop a folder here</strong></p>
        <p className="small muted">Person folders, tapes named after the person, and category folders like Female or Male all work. Up to {MAX_FILES} files; tapes up to 256 MB and 30 minutes. Uploading starts by itself after the check.</p>
        <div className="button-row">
          <button className="button button-primary" onClick={() => folderInput.current?.click()}>Choose folder</button>
          <button className="button" onClick={() => filesInput.current?.click()}>Choose files</button>
        </div>
        <input ref={folderInput} className="file-input" type="file" multiple aria-label="Cast folder" onChange={event => { void take(filesFromList(event.target.files ?? [])); event.target.value = ''; }} />
        <input ref={filesInput} className="file-input" type="file" multiple accept=".mp4,.mov,.webm,.mkv,.m4v,.jpg,.jpeg,.png,.webp,.heic" aria-label="Cast files" onChange={event => { void take(filesFromList(event.target.files ?? [])); event.target.value = ''; }} />
      </div>}
      {phase.step === 'reading' && <Progress label={`Reading ${phase.done} of ${phase.total} files`} value={phase.done} total={phase.total} note="Fingerprints are made on this computer; nothing is uploaded yet." />}
      {phase.step === 'checking' && <Progress label="Checking against the library" note="Names and fingerprints only." />}
      {result && counts && ['checked', 'sending', 'paused', 'finished'].includes(phase.step) && <>
        <div className="cast-intake-summary" aria-label="Summary">
          {folder && <span className="cast-intake-folder"><Icon name="file" /> {folder}</span>}
          <span className="badge">{plural(counts.people, 'person', 'people')}</span>
          <span className="badge badge-ok">{counts.known} in the library</span>
          <span className="badge">{counts.new} new</span>
          <span className="badge badge-outline">{plural(counts.already_there, 'file')} already there</span>
          {counts.repeats > 0 && <span className="badge badge-outline">{counts.repeats} repeats in the folder</span>}
          {(counts.skipped + tooLongCount) > 0 && <span className="badge badge-outline">{plural(counts.skipped + tooLongCount, 'file')} skipped</span>}
        </div>
        {phase.step !== 'checked' && <SendList statuses={statusList} started={started} />}
        {maybe.length > 0 && <section className="cast-intake-report" aria-label="Probable duplicates">
          <p className="small"><strong>{plural(maybe.length, 'new person', 'new people')} may already be in the library.</strong> They were added as new and linked as “Probably the same person”; open their profile to merge them or keep them apart.</p>
          <ul className="cast-intake-report-list small">{maybe.slice(0, 100).map(row => <MaybeRow key={row.ref} row={row} result={result} />)}</ul>
        </section>}
        {skippedPeople.length > 0 && <details className="cast-intake-skipped"><summary className="small">{plural(skippedPeople.length, 'group')} not brought in</summary>
          <ul className="small muted">{skippedPeople.slice(0, 200).map(row => <li key={row.ref} dir="auto">{row.ref.replace(/\/#unnamed$/u, '')} — {row.reasons.map(reason => SKIP_REASON[reason]).filter(Boolean).join(' · ') || 'Not brought in'}</li>)}</ul></details>}
        {result.skipped.length > 0 && <details className="cast-intake-skipped"><summary className="small">{plural(result.skipped.length, 'file')} skipped</summary>
          <ul className="small muted">{result.skipped.slice(0, 200).map(file => <li key={file.path}>{file.path} — {file.reason === 'too_big' ? 'Too big' : file.reason === 'empty' ? 'Empty' : 'Not a video or photo'}</li>)}</ul></details>}
      </>}
    </div>
  </SideSheet>;
}

function Progress({ label, value, total, note }: { label: string; value?: number; total?: number; note?: string }) {
  return <div className="cast-intake-progress" role="status">
    <p><strong>{label}</strong></p>
    <progress max={total ?? undefined} value={value ?? undefined} />
    {note && <p className="small muted">{note}</p>}
  </div>;
}

function MaybeRow({ row, result }: { row: CastIntakePeopleRow; result: CastIntakeCheckResult }) {
  const names = row.maybe_same.map(id => result.library[id]?.name ?? result.library[id]?.name_ar ?? 'a library profile');
  return <li><span dir="auto"><strong>{newPersonName(row)}</strong></span> — may be <span dir="auto">{names.join(', ')}</span></li>;
}

function SendList({ statuses, started }: { statuses: ItemStatus[]; started: CastIntakeStartRow[] }) {
  const working = statuses.filter(s => s.state === 'working');
  const problems = statuses.filter(s => s.state === 'failed' || s.state === 'blocked');
  const refused = started.filter(row => row.project === 'refused' || row.error);
  const done = statuses.filter(s => s.state === 'done' || s.state === 'already').length;
  return <div className="cast-intake-send stack">
    <progress max={statuses.length || 1} value={done} aria-label="Files sent" />
    {statuses.length > 0 && <p className="small">{done} of {plural(statuses.length, 'file')} sent</p>}
    {started.length > 0 && <p className="small">{plural(started.filter(r => r.created).length, 'new profile')} made · {plural(started.filter(r => r.project === 'added').length, 'person', 'people')} added to the project{started.some(r => r.project === 'with_tape') ? ` · ${started.filter(r => r.project === 'with_tape').length} join when their tape is processed` : ''}</p>}
    {working.length > 0 && <ul className="small muted">{working.slice(0, 8).map(s => <li key={s.path}>Sending {s.path.split('/').at(-1)}</li>)}</ul>}
    {refused.length > 0 && <ul className="small cast-intake-problems">{refused.map(row => <li key={row.ref}><Icon name="alert" /> {row.ref.split('/').at(-1)}: {row.error?.message ?? 'Not added to the project.'}</li>)}</ul>}
    {problems.length > 0 && <ul className="small cast-intake-problems">{problems.slice(0, 50).map(s => <li key={s.path}><Icon name="alert" /> {s.path.split('/').at(-1)}: {s.message}</li>)}</ul>}
  </div>;
}
