'use client';

import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { CastIntakeCheckResult, CastIntakePeopleRow, CastIntakeStartRow, IntakeLabel } from '../../../../packages/domain/src/cast-intake';
import { api, errorMessage, type Actor } from '../api';
import { ErrorNotice } from '../Feedback';
import { Icon } from '../Icon';
import { useJobCenter } from '../jobs/JobCenter';
import { SideSheet, type SheetPlace } from '../slide-editor/SideSheet';
import { commonFolder, filesFromDrop, filesFromList, type PickedFile } from '../../lib/cast-intake/folder';
import { fingerprintFiles, type Fingerprint } from '../../lib/cast-intake/fingerprint';
import { batchIdFor, buildPlan, defaultDecisions, defaultLabels, labelKey, type RowDecision } from '../../lib/cast-intake/plan';
import { runIntake, type ItemStatus } from '../../lib/cast-intake/runner';

/** The most files one check takes; larger folders are split. */
const MAX_FILES = 5000;
const TAPE_MAX_MS = 30 * 60 * 1000;
type Phase =
  | { step: 'choose' }
  | { step: 'reading'; done: number; total: number }
  | { step: 'checking' }
  | { step: 'sorting' }
  | { step: 'sending' }
  | { step: 'finished' };
type Group = 'check' | 'new' | 'known_new' | 'known_nothing';

function groupOf(row: CastIntakePeopleRow): Group {
  if (row.verdict === 'check') return 'check';
  if (row.verdict === 'new') return 'new';
  return row.files.some(f => f.verdict === 'new_tape' || f.verdict === 'new_photo') ? 'known_new' : 'known_nothing';
}
const GROUP_TITLE: Record<Group, string> = { check: 'Check', new: 'New people', known_new: 'In the library — new material', known_nothing: 'In the library — nothing new' };
const REASON: Record<string, string> = {
  several_names: 'Several names in one file', sources_disagree: 'Folder and file name point at different people', name_uncertain: 'The name is a likely, not certain, match',
  namesakes: 'Several people have this name', files_on_several_profiles: 'These files are on more than one profile', files_and_name_disagree: 'The files belong to someone else than the name',
  no_name: 'No name in the folder or file names', one_word_name: 'One word is not enough to be sure',
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Bring in cast" (c18): drop a folder, see who is new and who is already in the library, decide the unclear ones, then
 * upload only what is new. Nothing is sent before the check except paths, sizes and fingerprints. */
export function CastIntakeSheet({ actor, workspaceId, storageOrigin, onClose, onFinished, place }: {
  actor: Actor; workspaceId: string | null; storageOrigin?: string; onClose: () => void; onFinished?: () => void; place?: SheetPlace;
}) {
  const center = useJobCenter();
  const [phase, setPhase] = useState<Phase>({ step: 'choose' });
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<PickedFile[]>([]);
  const [fingerprints, setFingerprints] = useState<Fingerprint[]>([]);
  const [result, setResult] = useState<CastIntakeCheckResult | null>(null);
  const [decisions, setDecisions] = useState<Record<string, RowDecision>>({});
  const [labels, setLabels] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<Record<Group, boolean>>({ check: true, new: true, known_new: true, known_nothing: false });
  const [statuses, setStatuses] = useState<Record<string, ItemStatus>>({});
  const [started, setStarted] = useState<CastIntakeStartRow[]>([]);
  const [dragging, setDragging] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const folderInput = useRef<HTMLInputElement>(null); const filesInput = useRef<HTMLInputElement>(null);
  useEffect(() => { folderInput.current?.setAttribute('webkitdirectory', ''); }, []);
  useEffect(() => () => abort.current?.abort(), []);

  const files = useMemo(() => new Map(picked.map(p => [p.path, p.file])), [picked]);
  const tooLong = useMemo(() => new Set(fingerprints.filter(f => (f.duration_ms ?? 0) > TAPE_MAX_MS).map(f => f.path)), [fingerprints]);
  const plan = useMemo(() => (result ? buildPlan(result, decisions, labels, { tooLong }) : null), [result, decisions, labels, tooLong]);
  const covers = useCovers(result, files);
  const canUpload = Boolean(workspaceId && storageOrigin && actor.capabilities?.includes('cast.upload'));

  async function take(list: PickedFile[]) {
    setError('');
    if (!list.length) { setError('No files were found in what you chose.'); return; }
    if (list.length > MAX_FILES) { setError(`This folder has ${list.length} files. Bring in at most ${MAX_FILES} at a time: choose its sub-folders one by one.`); return; }
    const controller = new AbortController(); abort.current = controller;
    setPicked(list); setPhase({ step: 'reading', done: 0, total: list.length });
    try {
      const prints = await fingerprintFiles(list, (done, total) => setPhase({ step: 'reading', done, total }), 4, controller.signal);
      setFingerprints(prints); setPhase({ step: 'checking' });
      const checked = (await api<CastIntakeCheckResult>('/api/v1/cast-intake/check', { method: 'POST', signal: controller.signal,
        body: JSON.stringify({ files: prints, ...(workspaceId ? { workspace_id: workspaceId } : {}) }) })).data;
      setResult(checked); setDecisions(defaultDecisions(checked)); setLabels(defaultLabels(checked));
      setOpen({ check: true, new: true, known_new: true, known_nothing: false }); setPhase({ step: 'sorting' });
    } catch (e) { if (!controller.signal.aborted) { setError(errorMessage(e)); setPhase({ step: 'choose' }); } }
  }
  async function drop(event: DragEvent) {
    event.preventDefault(); setDragging(false);
    try { await take(await filesFromDrop(event.dataTransfer.items)); } catch (e) { setError(errorMessage(e)); }
  }
  async function send() {
    if (!result || !plan || !workspaceId || !storageOrigin) return;
    setError(''); const controller = new AbortController(); abort.current = controller; setPhase({ step: 'sending' });
    try {
      const batchId = await batchIdFor(actor.id, workspaceId, fingerprints.map(f => ({ path: f.path, size: f.size })));
      const digests = new Map(fingerprints.filter(f => f.sha256).map(f => [f.path, f.sha256!]));
      const photoHashes = new Map(fingerprints.filter(f => f.perceptual_hash).map(f => [f.path, f.perceptual_hash!]));
      await runIntake(plan, { batchId, workspaceId, storageOrigin, files, digests, photoHashes, signal: controller.signal,
        onStatus: status => setStatuses(current => ({ ...current, [status.path]: status })),
        onStarted: rows => setStarted(rows),
        onTapeQueued: (jobId, fileName) => center.trackJob({ jobId, jobKind: 'candidate_scan', title: 'Processing tape', fileName }) });
      if (!controller.signal.aborted) { setPhase({ step: 'finished' }); onFinished?.(); }
    } catch (e) { if (!controller.signal.aborted) { setError(errorMessage(e)); setPhase({ step: 'sorting' }); } }
  }
  function decide(ref: string, decision: RowDecision) { setDecisions(current => ({ ...current, [ref]: decision })); }

  const counts = result?.counts; const folder = commonFolder(picked);
  const grouped = useMemo(() => {
    const out: Record<Group, CastIntakePeopleRow[]> = { check: [], new: [], known_new: [], known_nothing: [] };
    for (const row of result?.people ?? []) out[groupOf(row)].push(row);
    return out;
  }, [result]);
  const labelBar = useMemo(() => {
    const seen = new Map<string, { label: IntakeLabel; people: number }>();
    // Labels only fill facts of new profiles, so only people who may become new are counted.
    for (const row of result?.people ?? []) if (row.verdict !== 'known') for (const label of row.labels) {
      const key = labelKey(label); const entry = seen.get(key) ?? { label, people: 0 }; entry.people++; seen.set(key, entry);
    }
    return [...seen.entries()];
  }, [result]);
  const statusList = Object.values(statuses);
  const sentDone = statusList.filter(s => s.state === 'done' || s.state === 'already').length;
  const failed = statusList.filter(s => s.state === 'failed' || s.state === 'blocked');

  const footer = phase.step === 'sorting' && plan ? <div className="button-row cast-intake-foot">
    <span className="small muted">{plan.counts.undecided ? `${plural(plan.counts.undecided, 'person', 'people')} to check first. ` : ''}{plan.counts.skipped_people ? `${plural(plan.counts.skipped_people, 'person', 'people')} skipped. ` : ''}</span>
    {canUpload
      ? <button className="button button-primary" disabled={!plan.people.length || plan.counts.undecided > 0} onClick={() => void send()}>
        <Icon name="upload" /> Upload {plural(plan.counts.tapes, 'tape')} and {plural(plan.counts.photos, 'photo')} · {plan.counts.created} new, {plan.counts.existing} in the library
      </button>
      : <span className="small">{workspaceId ? 'Your account cannot upload cast material.' : 'Open a project to upload: in the library this shows who is new and who is already here.'}</span>}
  </div>
    : phase.step === 'sending' ? <div className="button-row cast-intake-foot"><span className="small">{sentDone} of {statusList.length} files sent</span><button className="button" onClick={() => abort.current?.abort()}>Pause</button></div>
    : phase.step === 'finished' ? <div className="button-row cast-intake-foot"><span className="small">{failed.length ? `${plural(failed.length, 'file')} not sent — drop the same folder again to retry them.` : 'Everything new is uploading into the library. Tapes appear when they are processed.'}</span><button className="button button-primary" onClick={onClose}>Done</button></div>
    : undefined;

  return <SideSheet mode="Cast" icon="user-plus" title="Bring in cast" description="Drop a casting folder. Only new people, tapes and photos are uploaded." descriptionTip onClose={() => { abort.current?.abort(); onClose(); }} footer={footer} place={place}>
    <div className="cast-intake stack-lg">
      {error && <ErrorNotice message={error} />}
      {phase.step === 'choose' && <div className={`cast-intake-drop${dragging ? ' is-dragging' : ''}`} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => void drop(event)}>
        <Icon name="upload" />
        <p><strong>Drop a folder here</strong></p>
        <p className="small muted">Person folders, tapes named after the person, and category folders like Female or Male all work. Up to {MAX_FILES} files; tapes up to 256 MB and 30 minutes.</p>
        <div className="button-row">
          <button className="button button-primary" onClick={() => folderInput.current?.click()}>Choose folder</button>
          <button className="button" onClick={() => filesInput.current?.click()}>Choose files</button>
        </div>
        <input ref={folderInput} className="file-input" type="file" multiple aria-label="Cast folder" onChange={event => { void take(filesFromList(event.target.files ?? [])); event.target.value = ''; }} />
        <input ref={filesInput} className="file-input" type="file" multiple accept=".mp4,.mov,.webm,.mkv,.m4v,.jpg,.jpeg,.png,.webp,.heic" aria-label="Cast files" onChange={event => { void take(filesFromList(event.target.files ?? [])); event.target.value = ''; }} />
      </div>}
      {phase.step === 'reading' && <Progress label={`Reading ${phase.done} of ${phase.total} files`} value={phase.done} total={phase.total} note="Fingerprints are made on this computer; nothing is uploaded yet." />}
      {phase.step === 'checking' && <Progress label="Checking against the library" note="Names and fingerprints only." />}
      {result && counts && ['sorting', 'sending', 'finished'].includes(phase.step) && <>
        <div className="cast-intake-summary" aria-label="Summary">
          {folder && <span className="cast-intake-folder"><Icon name="file" /> {folder}</span>}
          <span className="badge">{plural(counts.people, 'person', 'people')}</span>
          <span className="badge badge-ok">{counts.known} in the library</span>
          <span className="badge">{counts.new} new</span>
          {counts.check > 0 && <span className="badge badge-warn">{counts.check} to check</span>}
          <span className="badge badge-outline">{plural(counts.already_there, 'file')} already there</span>
          {counts.repeats > 0 && <span className="badge badge-outline">{counts.repeats} repeats in the folder</span>}
          {(counts.skipped + tooLong.size) > 0 && <span className="badge badge-outline">{counts.skipped + tooLong.size} skipped</span>}
        </div>
        {labelBar.length > 0 && phase.step === 'sorting' && <fieldset className="cast-intake-labels">
          <legend className="small">Folder labels for new people</legend>
          {labelBar.map(([key, { label, people }]) => <label key={key} className="cast-intake-label">
            <input type="checkbox" checked={Boolean(labels[key])} onChange={event => setLabels(current => ({ ...current, [key]: event.target.checked }))} />
            <span><strong>{label.from}</strong> → {label.kind === 'gender' ? `Gender: ${label.value === 'female' ? 'Female' : 'Male'}` : `Country: ${label.value}`} · {plural(people, 'person', 'people')}</span>
          </label>)}
        </fieldset>}
        {phase.step !== 'sorting' && <SendList statuses={statusList} started={started} />}
        {phase.step === 'sorting' && (['check', 'new', 'known_new', 'known_nothing'] as Group[]).filter(group => grouped[group].length).map(group =>
          <section key={group} className={`cast-intake-group is-${group}`}>
            <button className="cast-intake-group-head" aria-expanded={open[group]} onClick={() => setOpen(current => ({ ...current, [group]: !current[group] }))}>
              <Icon name={open[group] ? 'chevron-down' : 'chevron-right'} /> {GROUP_TITLE[group]} <span className="count">{grouped[group].length}</span>
            </button>
            {open[group] && <ul className="cast-intake-rows">{grouped[group].map(row =>
              <PersonRow key={row.ref} row={row} result={result} decision={decisions[row.ref] ?? { action: 'undecided' }} cover={covers.get(row.ref)} tooLong={tooLong} onDecide={decision => decide(row.ref, decision)} />)}
            </ul>}
          </section>)}
        {phase.step === 'sorting' && result.skipped.length > 0 && <details className="cast-intake-skipped"><summary className="small">{plural(result.skipped.length, 'file')} skipped</summary>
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

function PersonRow({ row, result, decision, cover, tooLong, onDecide }: { row: CastIntakePeopleRow; result: CastIntakeCheckResult; decision: RowDecision; cover?: string; tooLong: ReadonlySet<string>; onDecide: (decision: RowDecision) => void }) {
  const newTapes = row.files.filter(f => f.verdict === 'new_tape' && !tooLong.has(f.path)).length;
  const newPhotos = row.files.filter(f => f.verdict === 'new_photo').length;
  const there = row.files.filter(f => f.verdict === 'already_there').length;
  const person = row.candidate_id ? result.library[row.candidate_id] : undefined;
  const options = [...new Set([...(row.candidate_id ? [row.candidate_id] : []), ...row.alternatives])];
  const proposed = row.name_latin ?? row.name ?? row.name_ar ?? '';
  return <li className={`cast-intake-row${decision.action === 'skip' ? ' is-skipped' : ''}`}>
    <div className="cast-intake-cover" aria-hidden="true">{cover ? <img src={cover} alt="" /> : <Icon name="people" />}</div>
    <div className="cast-intake-main">
      <p className="cast-intake-name">
        <strong dir="auto">{decision.action === 'existing' ? result.library[decision.candidate_id]?.name ?? person?.name ?? 'Library profile' : decision.action === 'new' ? decision.name : row.name ?? 'No name'}</strong>
        {row.name_ar && row.name_ar !== row.name && <span className="muted" dir="rtl"> · {row.name_ar}</span>}
      </p>
      <p className="small muted">
        {[newTapes && `+${plural(newTapes, 'tape')}`, newPhotos && `+${plural(newPhotos, 'photo')}`, there && `${there} already there`].filter(Boolean).join(' · ') || 'Nothing new'}
        {row.sources.length > 0 && <> · from {row.sources.map(source => `${source.kind} “${source.text}”`).join(', ')}</>}
      </p>
      {row.reasons.length > 0 && <p className="small cast-intake-reason"><Icon name="alert" /> {row.reasons.map(reason => REASON[reason] ?? reason).join(' · ')}</p>}
      {row.verdict === 'check' || decision.action === 'undecided' ? <div className="cast-intake-choices" role="radiogroup" aria-label={`Who is ${row.name ?? 'this'}?`}>
        {options.map(id => <label key={id}><input type="radio" name={row.ref} checked={decision.action === 'existing' && decision.candidate_id === id} onChange={() => onDecide({ action: 'existing', candidate_id: id })} />
          <span dir="auto">{result.library[id]?.name ?? 'Library profile'}{result.library[id]?.name_ar ? ` · ${result.library[id]!.name_ar}` : ''}{result.library[id]?.tape_count ? ` · ${plural(result.library[id]!.tape_count!, 'tape')}` : ''}</span></label>)}
        <label><input type="radio" name={row.ref} checked={decision.action === 'new'} onChange={() => onDecide({ action: 'new', name: proposed || 'New person', name_ar: row.name_ar && row.name_ar !== proposed ? row.name_ar : null })} /><span>New person</span></label>
        <label><input type="radio" name={row.ref} checked={decision.action === 'skip'} onChange={() => onDecide({ action: 'skip' })} /><span>Skip</span></label>
      </div> : <div className="button-row cast-intake-actions">
        {decision.action === 'skip'
          ? <button className="button button-small" onClick={() => onDecide(row.candidate_id ? { action: 'existing', candidate_id: row.candidate_id } : { action: 'new', name: proposed || 'New person', name_ar: row.name_ar && row.name_ar !== proposed ? row.name_ar : null })}>Bring in</button>
          : <button className="button button-small" onClick={() => onDecide({ action: 'skip' })}>Skip</button>}
      </div>}
      {decision.action === 'new' && <label className="field cast-intake-rename"><span className="small">Name for the new profile</span>
        <input value={decision.name} dir="auto" maxLength={200} onChange={event => onDecide({ ...decision, name: event.target.value })} /></label>}
    </div>
  </li>;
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

/** A local picture per row (its first photo); the links are released when the result changes or the sheet closes. */
function useCovers(result: CastIntakeCheckResult | null, files: ReadonlyMap<string, File>): Map<string, string> {
  const covers = useMemo(() => {
    const made = new Map<string, string>();
    for (const row of result?.people ?? []) {
      const photo = row.files.find(f => f.kind === 'photo' && /\.(jpe?g|png|webp)$/iu.test(f.path));
      const file = photo && files.get(photo.path);
      if (file) made.set(row.ref, URL.createObjectURL(file));
    }
    return made;
  }, [result, files]);
  useEffect(() => () => { for (const url of covers.values()) URL.revokeObjectURL(url); }, [covers]);
  return covers;
}
