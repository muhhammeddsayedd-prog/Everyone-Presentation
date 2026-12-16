'use client';

import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { CastIntakeCheckResult, CastIntakePeopleRow, CastIntakeStartRow } from '../../../../packages/domain/src/cast-intake';
import { api, errorMessage, type Actor } from '../api';
import { ErrorNotice } from '../Feedback';
import { Icon, type IconName } from '../Icon';
import { useJobCenter } from '../jobs/JobCenter';
import { KpiNumber } from '../motion/KpiNumber';
import { SideSheet, type SheetPlace } from '../slide-editor/SideSheet';
import { commonFolder, filesFromDrop, filesFromList, type PickedFile } from '../../lib/cast-intake/folder';
import { fingerprintFiles, type Fingerprint } from '../../lib/cast-intake/fingerprint';
import { batchIdFor, buildPlan, defaultDecisions, defaultLabels, newPersonName, type IntakePlan } from '../../lib/cast-intake/plan';
import type { ItemStatus } from '../../lib/cast-intake/runner';
import { fingerprintLibraryPhotos, peopleToFingerprint } from '../../lib/cast-intake/library-fingerprints';
import { pauseIntakeRun, resumeIntakeRun, startIntakeRun, useIntakeRun } from '../../lib/cast-intake/manager';
import { canRememberFolders, filesFromHandle, pickFolder, type FolderHandle } from '../../lib/cast-intake/resume-store';

/** The most files one check takes; larger folders are split. */
const MAX_FILES = 5000;
const TAPE_MAX_MS = 30 * 60 * 1000;
type Phase =
  | { step: 'choose' }
  | { step: 'reading'; done: number; total: number }
  | { step: 'checking' }
  | { step: 'matching'; done: number; total: number }
  | { step: 'checked' }
  | { step: 'sending' }
  | { step: 'paused' }
  | { step: 'finished' };
const SKIP_REASON: Record<string, string> = { several_names: 'Several people in one file', no_name: 'Loose photos with no name' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** In the library only people with something to add go to start: new people, and known people with new tapes or photos.
 * Known people with nothing new are left out (there is no project to add them to). */
export function libraryPlan(plan: IntakePlan): IntakePlan {
  const withFiles = new Set(plan.uploads.map(item => item.ref));
  const people = plan.people.filter(person => person.action === 'new' || withFiles.has(person.ref));
  return { ...plan, people, counts: { ...plan.counts, people: people.length, existing: people.filter(p => p.action === 'existing').length } };
}

/** "Bring in cast" (c18, automatic since 2026-12-16): drop a folder; it is checked against the library and only new
 * people, tapes and photos upload, with no one sorting anything. When the check is unsure who someone is, they are made
 * new and linked to the likely profiles as probable duplicates (Merge / Different person in the library). Nothing is
 * sent before the check except paths, sizes and fingerprints. In a project, uploading starts by itself after the check;
 * in the library (no project) one button adds what is new, and there is no button when nothing is new. */
export function CastIntakeSheet({ actor, workspaceId, storageOrigin: givenOrigin, onClose, onFinished, place, runId: givenRun, files: givenFiles, handle: givenHandle }: {
  actor: Actor; workspaceId: string | null; storageOrigin?: string; onClose: () => void; onFinished?: () => void; place?: SheetPlace;
  /** Show a run that is already sending (the uploads dock reopens it). */
  runId?: string;
  /** A remembered folder read again after a reload: checked and sent at once. */
  files?: PickedFile[]; handle?: FolderHandle | null;
}) {
  const center = useJobCenter();
  const [localPhase, setPhase] = useState<Phase>({ step: 'choose' });
  const [localError, setError] = useState('');
  const [picked, setPicked] = useState<PickedFile[]>([]);
  const [checked, setResult] = useState<CastIntakeCheckResult | null>(null);
  // c18 upload speed: sending lives in the run manager, so closing this panel does not stop it.
  const [runId, setRunId] = useState<string | null>(givenRun ?? null);
  const live = useIntakeRun(runId);
  const phase: Phase = live ? { step: live.phase } : localPhase;
  const error = live?.error || localError;
  const result = live?.result ?? checked;
  const [dragging, setDragging] = useState(false);
  const [sessionOrigin, setSessionOrigin] = useState<string | undefined>();
  const abort = useRef<AbortController | null>(null);
  const run = useRef<{ plan: IntakePlan; fingerprints: Fingerprint[]; files: Map<string, File>; tooLong: number; handle: FolderHandle | null } | null>(null);
  const folderInput = useRef<HTMLInputElement>(null); const filesInput = useRef<HTMLInputElement>(null);
  useEffect(() => { folderInput.current?.setAttribute('webkitdirectory', ''); }, []);
  useEffect(() => () => abort.current?.abort(), []);

  const inLibrary = !workspaceId;
  const mayUpload = Boolean(actor.capabilities?.includes('cast.upload'));
  // The Library page does not pass the private Storage origin; the session has it.
  useEffect(() => {
    if (givenOrigin || !mayUpload) return;
    let current = true;
    api<{ storage_origin?: string }>('/api/session').then(read => { if (current) setSessionOrigin(read.data.storage_origin); }).catch(() => undefined);
    return () => { current = false; };
  }, [givenOrigin, mayUpload]);
  const storageOrigin = givenOrigin ?? sessionOrigin;
  const canUpload = Boolean(storageOrigin && mayUpload);

  async function take(list: PickedFile[], handle: FolderHandle | null = null, sendNow = false) {
    setError('');
    if (!list.length) { setError('No files were found in what you chose.'); return; }
    if (list.length > MAX_FILES) { setError(`This folder has ${list.length} files. Bring in at most ${MAX_FILES} at a time: choose its sub-folders one by one.`); return; }
    const controller = new AbortController(); abort.current = controller;
    setRunId(null); setPicked(list); setResult(null); setPhase({ step: 'reading', done: 0, total: list.length });
    try {
      const prints = await fingerprintFiles(list, (done, total) => setPhase({ step: 'reading', done, total }), 4, controller.signal);
      setPhase({ step: 'checking' });
      const check = async () => (await api<CastIntakeCheckResult>('/api/v1/cast-intake/check', { method: 'POST', signal: controller.signal,
        body: JSON.stringify({ files: prints, ...(workspaceId ? { workspace_id: workspaceId } : {}) }) })).data;
      let checked = await check();
      // Photos of people already here are compared with the library's own photos of them; photos stored before
      // fingerprints existed get theirs first (once), then the check runs again. A failure here only means those
      // photos are treated as new, as before.
      const known = mayUpload ? peopleToFingerprint(checked) : [];
      if (known.length) {
        try {
          setPhase({ step: 'matching', done: 0, total: 0 });
          if (await fingerprintLibraryPhotos(known, (done, total) => setPhase({ step: 'matching', done, total }), controller.signal)) { setPhase({ step: 'checking' }); checked = await check(); }
        } catch (e) { if (controller.signal.aborted) throw e; }
      }
      const tooLong = new Set(prints.filter(f => (f.duration_ms ?? 0) > TAPE_MAX_MS).map(f => f.path));
      const full = buildPlan(checked, defaultDecisions(checked), defaultLabels(checked), { tooLong });
      const plan = inLibrary ? libraryPlan(full) : full;
      run.current = { plan, fingerprints: prints, files: new Map(list.map(p => [p.path, p.file])), tooLong: tooLong.size, handle };
      setResult(checked);
      // In a project uploading starts by itself; in the library the person presses Add (or Resume, for a remembered folder).
      if ((!inLibrary || sendNow) && canUpload && plan.people.length) await send();
      else setPhase({ step: 'checked' });
    } catch (e) { if (!controller.signal.aborted) { setError(errorMessage(e)); setPhase({ step: 'choose' }); } }
  }
  async function drop(event: DragEvent) {
    event.preventDefault(); setDragging(false);
    // The folder handle (Chrome, Edge) must be asked for before the first await, like the entries.
    const items = event.dataTransfer.items;
    const asking = items.length === 1 ? (items[0] as DataTransferItem & { getAsFileSystemHandle?: () => Promise<{ kind: string } | null> }).getAsFileSystemHandle?.() : undefined;
    try {
      const list = await filesFromDrop(items);
      const handle = await asking?.catch(() => null);
      await take(list, handle?.kind === 'directory' ? handle as FolderHandle : null);
    } catch (e) { setError(errorMessage(e)); }
  }
  async function chooseFolder() {
    if (!canRememberFolders()) { folderInput.current?.click(); return; }
    const handle = await pickFolder(); if (!handle) return;
    try { await take(await filesFromHandle(handle), handle); } catch (e) { setError(errorMessage(e)); }
  }
  // A remembered folder read again after a reload: check it and send what is still missing.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !givenFiles?.length || !storageOrigin) return;
    resumed.current = true; void take(givenFiles, givenHandle ?? null, true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [givenFiles, storageOrigin]);
  /** Hand the checked folder to the run manager (the same folder gives the same batch; finished steps are not repeated). */
  async function send() {
    const current = run.current;
    if (!current || !storageOrigin) return;
    setError('');
    try {
      const { plan, fingerprints, files, tooLong, handle } = current;
      const batchId = await batchIdFor(actor.id, workspaceId, fingerprints.map(f => ({ path: f.path, size: f.size })));
      const digests = new Map(fingerprints.filter(f => f.sha256).map(f => [f.path, f.sha256!]));
      const photoHashes = new Map(fingerprints.filter(f => f.perceptual_hash).map(f => [f.path, f.perceptual_hash!]));
      setRunId(startIntakeRun({ id: batchId, title: commonFolder(picked) ?? (picked.length === 1 ? picked[0]!.path : `${picked.length} files`), workspaceId,
        result: checked!, plan, tooLong, files, digests, photoHashes, storageOrigin, handle,
        onTapeQueued: (jobId, fileName) => center.trackJob({ jobId, jobKind: 'candidate_scan', title: 'Processing tape', fileName }), onFinished }));
    } catch (e) { setError(errorMessage(e)); setPhase({ step: 'checked' }); }
  }

  const counts = result?.counts; const folder = live?.title ?? commonFolder(picked);
  const plan = live?.plan ?? run.current?.plan;
  const tooLongCount = live?.tooLong ?? run.current?.tooLong ?? 0;
  const statusList = live?.statuses ?? [];
  const started: CastIntakeStartRow[] = live?.started ?? [];
  const sentDone = statusList.filter(s => s.state === 'done' || s.state === 'already').length;
  const failed = statusList.filter(s => s.state === 'failed' || s.state === 'blocked');
  const maybe = useMemo(() => (result?.people ?? []).filter(row => row.verdict === 'new' && row.maybe_same.length), [result]);
  const skippedPeople = useMemo(() => (result?.people ?? []).filter(row => row.verdict === 'skip'), [result]);
  const newPeople = plan?.counts.created ?? 0;
  const knownWithFiles = plan ? plan.people.filter(p => p.action === 'existing' && plan.uploads.some(u => u.ref === p.ref)).length : 0;
  const somethingNew = Boolean(plan?.people.length);
  const addLabel = newPeople ? `Add ${plural(newPeople, 'new person', 'new people')} to the library` : `Add new files to ${plural(knownWithFiles, 'person', 'people')}`;
  const showResult = Boolean(result && counts && ['checked', 'sending', 'paused', 'finished'].includes(phase.step));
  const before = phase.step === 'checked';

  const footer = phase.step === 'sending' ? <div className="cast-intake-foot"><span className="cast-intake-foot-note"><span className="cast-intake-live" aria-hidden="true" />{sentDone} of {plural(statusList.length, 'file')} sent · you can close this panel, sending continues</span><button className="button" onClick={() => runId && pauseIntakeRun(runId)}>Pause</button></div>
    : phase.step === 'paused' ? <div className="cast-intake-foot"><span className="cast-intake-foot-note">Paused. Nothing already sent is sent again.</span><button className="button button-primary" onClick={() => runId ? resumeIntakeRun(runId) : void send()}><Icon name="upload" /> Continue</button></div>
    : phase.step === 'finished' ? <div className="cast-intake-foot"><span className="cast-intake-foot-note">{failed.length ? `${plural(failed.length, 'file')} not sent — drop the same folder again to retry them.` : 'Everything new is uploading into the library. Tapes appear when they are processed.'}</span><button className="button button-primary" onClick={onClose}>Done</button></div>
    : phase.step === 'checked' ? <div className="cast-intake-foot">
      <span className="cast-intake-foot-note">{!somethingNew ? 'Nothing new to bring in: everyone and every file is already in the library.' : !canUpload ? 'Your account cannot upload cast material.'
        : inLibrary ? 'Only what is new is uploaded. No project is needed.' : ''}</span>
      <div className="cast-intake-foot-actions">
        {somethingNew && canUpload && inLibrary ? <>
          <button className="button" onClick={onClose}>Close</button>
          <button className="button button-primary" onClick={() => void send()}><Icon name="user-plus" /> {addLabel}</button>
        </> : <button className="button button-primary" onClick={onClose}>Done</button>}
      </div>
    </div>
    : undefined;

  return <SideSheet mode="Cast" icon="user-plus" title="Bring in cast" description="Drop a casting folder. Only new people, tapes and photos are uploaded." descriptionTip onClose={() => { abort.current?.abort(); onClose(); }} footer={footer} place={place}>
    {/* Closing stops only reading and checking; a run that is sending keeps going (the uploads dock shows it). */}
    <div className="cast-intake">
      {error && <ErrorNotice message={error} />}
      {phase.step === 'choose' && <div className={`cast-intake-stage${dragging ? ' is-dragging' : ''}`} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => void drop(event)}>
        <div className="cast-intake-stage-mark" aria-hidden="true"><span /><Icon name="upload" /></div>
        <h3 className="cast-intake-stage-title">Drop a casting folder</h3>
        <p className="cast-intake-stage-text">Person folders, tapes named after the person, and category folders like Female or Male all work. Up to {MAX_FILES} files; tapes up to 256 MB and 30 minutes.</p>
        <div className="cast-intake-stage-actions">
          <button className="button button-primary" onClick={() => void chooseFolder()}><Icon name="projects" /> Choose folder</button>
          <button className="button" onClick={() => filesInput.current?.click()}><Icon name="file" /> Choose files</button>
        </div>
        <ol className="cast-intake-how">
          <HowStep icon="file" title="Read here" text="Fingerprints are made on this computer." />
          <HowStep icon="search" title="Checked" text="Names and fingerprints against the library." />
          <HowStep icon="upload" title="Only new" text={inLibrary ? 'You add what is new with one press.' : 'New people, tapes and photos upload by themselves.'} />
        </ol>
        <input ref={folderInput} className="file-input" type="file" multiple aria-label="Cast folder" onChange={event => { void take(filesFromList(event.target.files ?? [])); event.target.value = ''; }} />
        <input ref={filesInput} className="file-input" type="file" multiple accept=".mp4,.mov,.webm,.mkv,.m4v,.jpg,.jpeg,.png,.webp,.heic" aria-label="Cast files" onChange={event => { void take(filesFromList(event.target.files ?? [])); event.target.value = ''; }} />
      </div>}
      {phase.step === 'reading' && <Working step={0} inLibrary={inLibrary} label="Reading the folder" value={phase.done} total={phase.total}
        detail={`${phase.done} of ${plural(phase.total, 'file')}`} note="Fingerprints are made on this computer; nothing is uploaded yet." />}
      {phase.step === 'checking' && <Working step={1} inLibrary={inLibrary} label="Checking against the library" detail={plural(picked.length, 'file')} note="Only names and fingerprints are sent." />}
      {phase.step === 'matching' && <Working step={1} inLibrary={inLibrary} label="Comparing with their photos in the library" value={phase.done} total={phase.total || undefined}
        detail={phase.total ? `${phase.done} of ${plural(phase.total, 'library photo')}` : 'Looking for their photos'} note="Done once per person: photos they already have are not sent again." />}
      {showResult && result && counts && <>
        <section className="cast-intake-hero" aria-label="Summary">
          <div className="cast-intake-hero-head">
            {folder && <p className="cast-intake-eyebrow"><Icon name="projects" /> <span dir="auto">{folder}</span></p>}
            <h3 className="cast-intake-headline">{headline(counts.people, counts.known, counts.new, somethingNew)}</h3>
          </div>
          <div className="cast-intake-kpis">
            <Kpi value={counts.known} label="in the library" tone="ok" icon="check" />
            <Kpi value={counts.new} label="new" tone="new" icon="user-plus" />
            <Kpi value={counts.already_there} label={counts.already_there === 1 ? 'file already there' : 'files already there'} icon="layers" />
          </div>
          <p className="cast-intake-meta">
            <span>{plural(counts.people, 'person', 'people')}</span>
            {counts.repeats > 0 && <span>{counts.repeats} repeats in the folder</span>}
            {(counts.skipped + tooLongCount) > 0 && <span>{plural(counts.skipped + tooLongCount, 'file')} skipped</span>}
          </p>
        </section>
        {before && inLibrary && somethingNew && canUpload && plan && <section className="cast-intake-ready" aria-label="Ready to add">
          <span className="cast-intake-ready-mark" aria-hidden="true"><Icon name="library" /></span>
          <div>
            <p className="cast-intake-ready-title">Ready to add to the library</p>
            <p className="cast-intake-ready-text">{[newPeople ? plural(newPeople, 'new profile') : '', knownWithFiles ? `new files for ${plural(knownWithFiles, 'person', 'people')} already here` : '',
              plan.counts.tapes ? plural(plan.counts.tapes, 'tape') : '', plan.counts.photos ? plural(plan.counts.photos, 'photo') : ''].filter(Boolean).join(' · ')}</p>
          </div>
        </section>}
        {!before && <SendList statuses={statusList} started={started} inLibrary={inLibrary} />}
        {maybe.length > 0 && <section className="cast-intake-card" aria-label="Probable duplicates">
          <header className="cast-intake-card-head">
            <h3><Icon name="group" /> Probable duplicates <span className="cast-intake-count">{maybe.length}</span></h3>
            <p><strong>{plural(maybe.length, 'new person', 'new people')} may already be in the library.</strong> {before
              ? 'They will be added as new and linked as “Probably the same person”; open their profile afterwards to merge them or keep them apart.'
              : 'They were added as new and linked as “Probably the same person”; open their profile to merge them or keep them apart.'}</p>
          </header>
          <ul className="cast-intake-dupes">{maybe.slice(0, 100).map(row => <MaybeRow key={row.ref} row={row} result={result} />)}</ul>
          {maybe.length > 100 && <p className="cast-intake-note">and {maybe.length - 100} more</p>}
        </section>}
        {(skippedPeople.length > 0 || result.skipped.length > 0) && <div className="cast-intake-folds">
          {skippedPeople.length > 0 && <details className="cast-intake-fold"><summary>{plural(skippedPeople.length, 'group')} not brought in</summary>
            <ul>{skippedPeople.slice(0, 200).map(row => <li key={row.ref}><span dir="auto">{row.ref.replace(/\/#unnamed$/u, '')}</span><span className="cast-intake-why">{row.reasons.map(reason => SKIP_REASON[reason]).filter(Boolean).join(' · ') || 'Not brought in'}</span></li>)}</ul></details>}
          {result.skipped.length > 0 && <details className="cast-intake-fold"><summary>{plural(result.skipped.length, 'file')} skipped</summary>
            <ul>{result.skipped.slice(0, 200).map(file => <li key={file.path}><span dir="auto">{file.path}</span><span className="cast-intake-why">{file.reason === 'too_big' ? 'Too big' : file.reason === 'empty' ? 'Empty' : 'Not a video or photo'}</span></li>)}</ul></details>}
        </div>}
      </>}
    </div>
  </SideSheet>;
}

function headline(people: number, known: number, fresh: number, somethingNew: boolean): string {
  if (!people) return 'No people found in this folder';
  if (!fresh && !somethingNew) return `${people === 1 ? 'This person is' : `All ${people} people are`} already in the library`;
  if (!fresh) return 'Everyone is already here, with new files for some';
  if (!known) return `${plural(fresh, 'new person', 'new people')} in this folder`;
  return `${plural(fresh, 'new person', 'new people')}, ${known} already in the library`;
}

function HowStep({ icon, title, text }: { icon: IconName; title: string; text: string }) {
  return <li><span className="cast-intake-how-icon" aria-hidden="true"><Icon name={icon} /></span><strong>{title}</strong><span>{text}</span></li>;
}

function Kpi({ value, label, tone, icon }: { value: number; label: string; tone?: 'ok' | 'new'; icon: IconName }) {
  return <div className="cast-intake-kpi" data-tone={tone}>
    <span className="cast-intake-kpi-icon" aria-hidden="true"><Icon name={icon} /></span>
    <span className="cast-intake-kpi-value"><KpiNumber value={value} /></span>{' '}<span className="cast-intake-kpi-label">{label}</span>
  </div>;
}

const STEPS = ['Read', 'Check', 'Upload'];
function Steps({ step, inLibrary }: { step: number; inLibrary: boolean }) {
  return <ol className="cast-intake-steps" aria-label="Steps">{STEPS.map((name, i) => <li key={name} data-state={i < step ? 'done' : i === step ? 'active' : 'todo'} aria-current={i === step ? 'step' : undefined}>
    <span className="cast-intake-step-dot" aria-hidden="true">{i < step ? <Icon name="check" /> : i + 1}</span>{i === 2 && inLibrary ? 'Add' : name}</li>)}</ol>;
}

function Working({ step, inLibrary, label, value, total, detail, note }: { step: number; inLibrary: boolean; label: string; value?: number; total?: number; detail?: string; note?: string }) {
  const percent = total ? Math.round(((value ?? 0) / total) * 100) : null;
  return <div className="cast-intake-working" role="status">
    <Steps step={step} inLibrary={inLibrary} />
    <div className="cast-intake-working-main">
      <p className="cast-intake-working-figure">{percent === null ? <span className="cast-intake-pulse" aria-hidden="true" /> : <>{percent}<small>%</small></>}</p>
      <div>
        <p className="cast-intake-working-label">{label}</p>
        {detail && <p className="cast-intake-working-detail">{detail}</p>}
      </div>
    </div>
    <Bar value={value} total={total} />
    {note && <p className="cast-intake-note">{note}</p>}
  </div>;
}

/** A native progress (for assistive tech and tests) under a drawn bar. */
function Bar({ value, total, label }: { value?: number; total?: number; label?: string }) {
  const indeterminate = !total;
  return <div className="cast-intake-bar" data-indeterminate={indeterminate || undefined}>
    <progress max={total || undefined} value={indeterminate ? undefined : value} aria-label={label} />
    <span style={indeterminate ? undefined : { transform: `scaleX(${Math.min(1, (value ?? 0) / total!)})` }} aria-hidden="true" />
  </div>;
}

function MaybeRow({ row, result }: { row: CastIntakePeopleRow; result: CastIntakeCheckResult }) {
  const names = row.maybe_same.map(id => result.library[id]?.name ?? result.library[id]?.name_ar ?? 'a library profile');
  return <li className="cast-intake-dupe">
    <span className="cast-intake-dupe-new" dir="auto">{newPersonName(row)}</span>
    <span className="cast-intake-dupe-may">may be</span>
    <span className="cast-intake-chips">{names.map((name, i) => <span key={`${name}-${i}`} className="cast-intake-chip" dir="auto">{name}</span>)}</span>
  </li>;
}

function SendList({ statuses, started, inLibrary }: { statuses: ItemStatus[]; started: CastIntakeStartRow[]; inLibrary: boolean }) {
  const working = statuses.filter(s => s.state === 'working');
  const problems = statuses.filter(s => s.state === 'failed' || s.state === 'blocked');
  const refused = started.filter(row => row.project === 'refused' || row.error);
  const done = statuses.filter(s => s.state === 'done' || s.state === 'already').length;
  const made = started.filter(r => r.created).length;
  const added = started.filter(r => r.project === 'added').length;
  const waiting = started.filter(r => r.project === 'with_tape').length;
  const allDone = statuses.length > 0 && done === statuses.length;
  return <section className="cast-intake-card cast-intake-send" aria-label="Upload">
    <div className="cast-intake-working-main">
      <p className="cast-intake-working-figure">{statuses.length ? <>{done}<small>/{statuses.length}</small></> : <Icon name="check" />}</p>
      <div>
        <p className="cast-intake-working-label">{!statuses.length ? 'No files to upload' : allDone ? 'All files sent' : 'Uploading new material'}</p>
        {statuses.length > 0 && <p className="cast-intake-working-detail">{done} of {plural(statuses.length, 'file')} sent</p>}
      </div>
    </div>
    <Bar value={done} total={statuses.length || 1} label="Files sent" />
    {started.length > 0 && <p className="cast-intake-meta">
      <span>{plural(made, 'new profile')} made</span>
      {!inLibrary && <span>{plural(added, 'person', 'people')} added to the project</span>}
      {!inLibrary && waiting > 0 && <span>{waiting} join when their tape is processed</span>}
    </p>}
    {working.length > 0 && <ul className="cast-intake-working-files">{working.slice(0, 8).map(s => <li key={s.path} dir="auto"><span className="cast-intake-live" aria-hidden="true" />{s.path.split('/').at(-1)}</li>)}</ul>}
    {(refused.length > 0 || problems.length > 0) && <ul className="cast-intake-problems">
      {refused.map(row => <li key={row.ref}><Icon name="alert" /> <span><span dir="auto">{row.ref.split('/').at(-1)}</span>: {row.error?.message ?? (inLibrary ? 'Not brought in.' : 'Not added to the project.')}</span></li>)}
      {groupProblems(problems).map(group => group.files.length === 1
        ? <li key={group.message}><Icon name="alert" /> <span><span dir="auto">{group.files[0]}</span>: {group.message}</span></li>
        : <li key={group.message}><Icon name="alert" /> <details className="cast-intake-problem-group"><summary>{plural(group.files.length, 'file')}: {group.message}</summary>
          <ul>{group.files.slice(0, 200).map((name, i) => <li key={`${name}-${i}`} dir="auto">{name}</li>)}</ul>{group.files.length > 200 && <p className="cast-intake-note">and {group.files.length - 200} more</p>}</details></li>)}
    </ul>}
  </section>;
}

/** The same problem for many files is one line (with the files under it), not one red line per file. */
export function groupProblems(problems: readonly ItemStatus[]): { message: string; files: string[] }[] {
  const groups = new Map<string, string[]>();
  for (const item of problems) {
    const message = item.message ?? 'This file could not be sent.';
    groups.set(message, [...(groups.get(message) ?? []), item.path.split('/').at(-1) ?? item.path]);
  }
  return [...groups].map(([message, files]) => ({ message, files })).sort((a, b) => b.files.length - a.files.length);
}
