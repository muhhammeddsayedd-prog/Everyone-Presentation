// c18 Bring in cast for Claude (phase 4). Claude Code has the folder; its cast-folder script hands the listing over and
// sends the bytes with a ticket that acts as nobody. Every step that needs the person runs here, in their own session:
//   bring_in_cast {step: ticket}  → a ticket and the command to run (script: scan → listing)
//   check_cast_files {ticket_id}  → who is known / new / skipped, decided automatically (the same check as the Bring in cast sheet)
//   bring_in_cast {step: start}   → people created or added, upload targets saved for the script (script: upload)
//   bring_in_cast {step: finish}  → uploads completed, tapes queued for scanning
//   cast_intake_status {batch_id} → each tape's scan and each photo
// workspace_id "library" (instead of a project's id): the people and files go into the Cast Library only, no project.
import { castIntakeKey, type IntakeTicket } from '@eps/central';
import { DomainError, type CastIntakeCheckResult, type CastIntakeListing, type CastIntakePeopleRow, type CastIntakeStartRow } from '@eps/domain';
import { batchIdFor, buildPlan, defaultDecisions, defaultLabels, labelKey, newPersonName, type UploadItem } from '../cast-intake/plan';
import { invalid, mapLimit, type JourneyContext, type NextAction, type UploadTarget } from './context';

export interface IntakePorts {
  principalId: string;
  /** null: a library hand-over (no project). */
  createTicket(workspaceId: string | null): Promise<IntakeTicket & { ticket: string }>;
  getTicket(ticketId: string): Promise<IntakeTicket>;
  saveTicket(ticketId: string, input: { status: 'checked' | 'started' | 'finished' | 'cancelled'; result?: unknown; batch_id?: string; targets?: unknown[] }): Promise<IntakeTicket>;
  check(input: { files: unknown[]; workspace_id?: string }): Promise<CastIntakeCheckResult>;
  start(input: { workspace_id?: string; batch_id: string; people: unknown[] }, key: string): Promise<{ batch_id: string; people: CastIntakeStartRow[] }>;
  reservePhoto(input: Record<string, unknown>, key: string): Promise<{ upload_id: string; status: string; original: { upload_url: string | null }; thumb: { upload_url: string | null }; upload_headers: Record<string, string> }>;
  completePhoto(uploadId: string, key: string): Promise<{ status: string; photo_id: string | null }>;
  /** c18 upload speed: remove the caller's own expired or cancelled photo reservations and their stored files. */
  cleanLeftovers?(): Promise<{ removed_files: number; forgotten: number }>;
  status(batchId: string): Promise<{ batch_id: string; tapes: { filename: string; status: string; job_id: string | null; job_status: string | null; error_code: string | null; candidate_id: string | null }[];
    photos: { source_key: string; status: string; candidate_id: string }[] }>;
}

/** What the script reads back per file: where to send it (tapes: signed TUS; photos: two signed PUTs). */
export interface IntakeTarget {
  path: string; ref: string; kind: 'tape' | 'photo'; candidate_id: string | null;
  status: 'open' | 'completed' | 'already' | 'not_prepared' | 'blocked' | 'failed' | 'done' | 'not_sent';
  upload_id?: string; reserved_at?: string; message?: string; job_id?: string | null;
  tus?: { upload_url: string | null; upload_headers: Record<string, string>; upload_metadata: unknown; chunk_size: unknown };
  photo?: { original_url: string | null; thumb_url: string | null; upload_headers: Record<string, string> };
}

const TAPE_MAX_MS = 30 * 60 * 1000;
/** One call stays well inside the route's time limit; the rest continues on the next call (same keys, nothing repeats). */
const CALL_BUDGET_MS = 40_000;
/** Signed upload links last about two hours; older targets are refreshed when start runs again. */
const REFRESH_AFTER_MS = 60 * 60 * 1000;
const VIDEO_TYPES: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' };
const tapeMime = (path: string) => VIDEO_TYPES[path.split('.').at(-1)?.toLowerCase() ?? ''] ?? null;
const storedName = (path: string) => { const name = (path.split('/').at(-1) ?? 'file').replace(/[\p{C}\\]/gu, '').trim() || 'file'; return name.length <= 255 ? name : name.slice(-255); };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
/** bring_in_cast's workspace_id for the Cast Library only (no project). */
const LIBRARY = 'library';

function ports(ctx: JourneyContext): IntakePorts {
  if (!ctx.intake) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Bring in cast is not available in this server composition.', 503);
  return ctx.intake;
}
function ticketId(value: unknown): string {
  return typeof value === 'string' && UUID.test(value) ? value : invalid('ticket_id is the id bring_in_cast {step: "ticket"} returned.');
}
function scriptCommand(ctx: JourneyContext, step: 'scan' | 'upload', ticket: string) {
  const server = ctx.appOrigin ?? '<Studio address>';
  return step === 'scan'
    ? `node claude-skills/everyone-studio-files/scripts/cast-folder.mjs scan "<folder>" --server ${server} --ticket ${ticket}`
    : `node claude-skills/everyone-studio-files/scripts/cast-folder.mjs upload "<folder>" --server ${server} --ticket ${ticket}`;
}

/** One row as Claude sees it: names, the library match (or, for a new person, who they may also be), and what is new. */
function row(result: CastIntakeCheckResult, person: CastIntakePeopleRow, full: boolean) {
  const count = (verdict: string) => person.files.filter(f => f.verdict === verdict).length;
  const who = (id: string) => ({ candidate_id: id, name: result.library[id]?.name ?? null, name_ar: result.library[id]?.name_ar ?? null, tapes: result.library[id]?.tape_count ?? null });
  return { ref: person.ref, verdict: person.verdict, name: person.verdict === 'new' ? newPersonName(person) : person.name, name_ar: person.name_ar,
    ...(person.candidate_id ? { library: who(person.candidate_id) } : {}),
    ...(person.maybe_same.length ? { maybe_same: person.maybe_same.map(who) } : {}),
    ...(person.reasons.length ? { reasons: person.reasons } : {}),
    ...(full ? { sources: person.sources.map(s => `${s.kind}: ${s.text}`) } : {}),
    new_tapes: count('new_tape'), new_photos: count('new_photo'), already_there: count('already_there'),
    ...(person.labels.length ? { labels: person.labels.map(l => `${l.kind}=${l.value}${l.on ? '' : ' (off)'}`) } : {}) };
}
type Group = 'new' | 'known_new' | 'known_nothing' | 'skipped';
const GROUPS: Group[] = ['new', 'known_new', 'known_nothing', 'skipped'];
const groupOf = (person: CastIntakePeopleRow): Group => person.verdict === 'skip' ? 'skipped' : person.verdict === 'new' ? 'new'
  : person.files.some(f => f.verdict === 'new_tape' || f.verdict === 'new_photo') ? 'known_new' : 'known_nothing';

/** Check the handed-over folder against the library. Reads only; the result is kept on the ticket for start. */
export async function checkCastFiles(ctx: JourneyContext, id: string, body: Record<string, unknown>) {
  const intake = ports(ctx); const tid = ticketId(id);
  const show = body.show === undefined ? 'default' : typeof body.show === 'string' && ['default', ...GROUPS].includes(body.show) ? body.show : invalid('show is new, known_new, known_nothing or skipped.');
  const offset = body.offset === undefined ? 0 : Number.isSafeInteger(body.offset) && (body.offset as number) >= 0 ? body.offset as number : invalid('offset is a whole number.');
  let ticket = await intake.getTicket(tid);
  if (ticket.status === 'waiting') return { summary: 'The script has not handed over the folder yet. Run the scan command, then call check_cast_files again.', status: 'waiting', ticket_id: tid, next_actions: [] as NextAction[] };
  if (ticket.status === 'cancelled') invalid('This hand-over was cancelled. Start a new one with bring_in_cast {step: "ticket"}.');
  let result = ticket.result as CastIntakeCheckResult | null | undefined;
  if (ticket.status === 'listed' || !result) {
    const listing = ticket.listing as CastIntakeListing;
    result = await intake.check({ files: listing.files, ...(ticket.workspace_id ? { workspace_id: ticket.workspace_id } : {}) });
    ticket = await intake.saveTicket(tid, { status: 'checked', result });
  }
  const groups: Record<Group, CastIntakePeopleRow[]> = { new: [], known_new: [], known_nothing: [], skipped: [] };
  for (const person of result.people) groups[groupOf(person)].push(person);
  const page = (group: Group, size: number) => groups[group].slice(show === group ? offset : 0, (show === group ? offset : 0) + size).map(p => row(result!, p, group !== 'known_nothing'));
  const c = result.counts;
  const labels = [...new Map(result.people.flatMap(p => p.verdict === 'new' ? p.labels : []).map(l => [labelKey(l), l])).values()]
    .map(l => ({ from: l.from, label: `${l.kind}=${l.value}`, suggested: l.on }));
  const summary = `${plural(c.people, 'person', 'people')} in ${plural(c.files, 'file')}: ${c.known} already in the library, ${c.new} new`
    + `${c.maybe_same ? ` (${c.maybe_same} of them may also be someone in the library: they are linked as probable duplicates)` : ''}`
    + `${c.skipped_people ? `, ${c.skipped_people} skipped (group tapes or unnamed loose photos)` : ''}. `
    + `${plural(c.new_tapes, 'new tape')} and ${plural(c.new_photos, 'new photo')} will upload; ${plural(c.already_there, 'file')} are already there`
    + `${c.repeats ? `, ${c.repeats} repeat inside the folder` : ''}${c.skipped ? `, ${c.skipped} files skipped` : ''}. Everything is decided automatically: start when ready.`;
  const sizes: Record<Group, number> = show === 'default' ? { new: 100, known_new: 100, known_nothing: 0, skipped: 50 } : { new: 0, known_new: 0, known_nothing: 0, skipped: 0, [show as Group]: 200 };
  return { summary, status: 'checked', ticket_id: tid, workspace_id: ticket.workspace_id ?? LIBRARY, counts: c, labels,
    people: { new: page('new', sizes.new), known_new: page('known_new', sizes.known_new), known_nothing: page('known_nothing', sizes.known_nothing), skipped: page('skipped', sizes.skipped) },
    totals: { new: groups.new.length, known_new: groups.known_new.length, known_nothing: groups.known_nothing.length, skipped: groups.skipped.length },
    skipped: result.skipped.slice(0, 50),
    next_actions: [{ tool: 'bring_in_cast', arguments: { workspace_id: ticket.workspace_id ?? LIBRARY, body: { step: 'start', ticket_id: tid } },
      why: ticket.workspace_id ? 'Create the new people (linked to probable duplicates), add everyone to the project and reserve the uploads.'
        : 'Create the new people (linked to probable duplicates) in the library and reserve the uploads (no project).' }] as NextAction[] };
}

function labelsFrom(result: CastIntakeCheckResult, raw: unknown): Record<string, boolean> {
  if (raw === undefined || raw === 'suggested') return defaultLabels(result);
  if (raw === 'none') return {};
  if (!Array.isArray(raw)) invalid('labels is "suggested", "none", or a list of {from, label} to apply (from check_cast_files labels).');
  const out: Record<string, boolean> = {};
  for (const item of raw as { from?: unknown; label?: unknown }[]) {
    const [kind, value] = typeof item?.label === 'string' ? item.label.split('=') : [];
    if (typeof item?.from !== 'string' || !kind || !value) invalid('Each label is {from, label} as check_cast_files listed it.');
    out[`${kind}:${value}:${item.from}`] = true;
  }
  return out;
}

const CLOSED = ['expired', 'cancelled'];
async function reserve(ctx: JourneyContext, intake: IntakePorts, item: UploadItem, candidateId: string | undefined, listing: CastIntakeListing, workspaceId: string | null, batchId: string): Promise<IntakeTarget> {
  const base = { path: item.path, ref: item.ref, kind: item.kind, candidate_id: candidateId ?? null };
  if (!candidateId) return { ...base, status: 'blocked', message: 'This person was not created or added.' };
  const file = listing.files.find(f => f.path === item.path);
  if (!file) return { ...base, status: 'blocked', message: 'This file is not in the listing.' };
  const now = new Date().toISOString();
  if (item.kind === 'tape') {
    const mime = tapeMime(item.path);
    if (!mime) return { ...base, status: 'blocked', message: 'This video type cannot be uploaded.' };
    const body = { purpose: 'candidate_video', ...(workspaceId ? { workspace_id: workspaceId } : {}), candidate_id: candidateId, batch_id: batchId, filename: storedName(item.path), mime_type: mime, size_bytes: file.size,
      ...(file.sha256 ? { sha256: file.sha256 } : {}) };
    const create = async (key: string) => (await ctx.call<UploadTarget & { status: string; id: string }>('create_upload_session', { idempotency_key: key, body })).data;
    let session = await create(castIntakeKey(batchId, `${item.path}\u0000${file.sha256 ?? file.size}`, 'tape-reserve'));
    // A reservation that expired before it was sent is reserved once more (a key derived from it), never left stuck.
    if (CLOSED.includes(session.status)) session = await create(castIntakeKey(batchId, `${item.path}\u0000${session.id}`, 'tape-reserve-again'));
    return { ...base, status: session.status === 'open' ? 'open' : session.status === 'completed' ? 'completed' : 'failed', upload_id: session.id, reserved_at: now,
      ...(session.status === 'open' ? { tus: { upload_url: session.upload_url, upload_headers: session.upload_headers, upload_metadata: session.upload_metadata, chunk_size: session.chunk_size } } : {}) };
  }
  const prepared = listing.photos[item.path];
  if (!prepared) return { ...base, status: 'not_prepared', message: 'The script could not make a JPEG of this photo (it needs ffmpeg).' };
  try {
    const input = { ...(workspaceId ? { workspace_id: workspaceId } : {}), candidate_id: candidateId, batch_id: batchId, filename: item.path.length <= 500 ? item.path : item.path.slice(-500), ...prepared,
      ...(file.perceptual_hash ? { perceptual_hash: file.perceptual_hash } : {}) };
    let session = await intake.reservePhoto(input, castIntakeKey(batchId, `${item.path}\u0000${prepared.sha256}`, 'photo-reserve'));
    if (CLOSED.includes(session.status)) session = await intake.reservePhoto(input, castIntakeKey(batchId, `${item.path}\u0000${prepared.sha256}\u0000${session.upload_id}`, 'photo-reserve-again'));
    return { ...base, status: session.status === 'open' ? 'open' : session.status === 'completed' ? 'completed' : 'failed', upload_id: session.upload_id, reserved_at: now,
      ...(session.status === 'open' ? { photo: { original_url: session.original.upload_url, thumb_url: session.thumb.upload_url, upload_headers: session.upload_headers } } : {}) };
  } catch (error) {
    if (error instanceof DomainError && error.code === 'PHOTO_ALREADY_THERE') return { ...base, status: 'already', message: 'Already on this profile.' };
    throw error;
  }
}

/** The script-facing steps: ticket, start (reserve; repeat while more), finish (complete; repeat while more), cancel. */
export async function bringInCast(ctx: JourneyContext, workspace: string, body: Record<string, unknown>) {
  const workspaceId = workspace === LIBRARY ? null : workspace; const where = workspaceId ?? LIBRARY;
  const intake = ports(ctx); const now = ctx.now ?? Date.now; const began = now();
  const step = body.step;
  if (step === 'ticket') {
    const made = await intake.createTicket(workspaceId);
    return { summary: `A folder hand-over is ready (valid until ${made.expires_at}). Run the scan command in the folder's terminal; it sends only names, sizes and fingerprints. Then call check_cast_files.`,
      status: 'waiting', ticket_id: made.ticket_id, ticket: made.ticket, expires_at: made.expires_at, scan_command: scriptCommand(ctx, 'scan', made.ticket),
      next_actions: [{ tool: 'check_cast_files', arguments: { ticket_id: made.ticket_id }, why: 'After the scan command has finished.' }] as NextAction[] };
  }
  const tid = ticketId(body.ticket_id);
  if (step === 'cancel') { await intake.saveTicket(tid, { status: 'cancelled' }); return { summary: 'The hand-over is cancelled. Uploads already finished stay.', status: 'cancelled', ticket_id: tid, next_actions: [] as NextAction[] }; }
  const ticket = await intake.getTicket(tid);
  if (ticket.workspace_id !== workspaceId) invalid(ticket.workspace_id ? 'This ticket belongs to a project: use that project\'s workspace_id.' : 'This ticket is a library hand-over: use workspace_id "library".');
  const result = ticket.result as CastIntakeCheckResult | null | undefined; const listing = ticket.listing as CastIntakeListing | null | undefined;
  if (!result || !listing || !['checked', 'started', 'finished'].includes(ticket.status)) invalid('Run check_cast_files on this ticket first.');
  const targets = new Map(((ticket.targets ?? []) as unknown as IntakeTarget[]).map(t => [t.path, t]));

  if (step === 'start') {
    if (ticket.status === 'finished') invalid('This hand-over is finished. Start a new one for more files.');
    if (body.decisions !== undefined) invalid('Bring in cast decides every person automatically; send start without decisions.');
    const tooLong = new Set(listing!.files.filter(f => (f.duration_ms ?? 0) > TAPE_MAX_MS).map(f => f.path));
    const plan = buildPlan(result!, defaultDecisions(result!), labelsFrom(result!, body.labels), { tooLong });
    const batchId = ticket.batch_id ?? await batchIdFor(intake.principalId, workspaceId, listing!.files.map(f => ({ path: f.path, size: f.size })));
    const started = plan.people.length ? await intake.start({ ...(workspaceId ? { workspace_id: workspaceId } : {}), batch_id: batchId, people: plan.people }, castIntakeKey(batchId, 'start', 'start')) : { batch_id: batchId, people: [] };
    const ids = new Map(started.people.map(r => [r.ref, r.candidate_id ?? undefined]));
    const due = plan.uploads.filter(item => { const t = targets.get(item.path); return !t || t.status === 'open' && (!t.reserved_at || began - Date.parse(t.reserved_at) > REFRESH_AFTER_MS); });
    let next = 0; const pending: UploadItem[] = [];
    await mapLimit(due, 6, async item => {
      if (now() - began > CALL_BUDGET_MS) { pending.push(item); return; }
      next++;
      try { targets.set(item.path, await reserve(ctx, intake, item, ids.get(item.ref), listing!, workspaceId, batchId)); }
      catch (error) { targets.set(item.path, { path: item.path, ref: item.ref, kind: item.kind, candidate_id: ids.get(item.ref) ?? null, status: 'failed', message: error instanceof Error ? error.message : 'Could not reserve.' }); }
    });
    await intake.saveTicket(tid, { status: 'started', batch_id: batchId, targets: [...targets.values()] });
    const list = [...targets.values()]; const open = list.filter(t => t.status === 'open').length;
    const problems = list.filter(t => ['failed', 'blocked', 'not_prepared'].includes(t.status));
    const more = pending.length > 0;
    const linked = started.people.filter(r => (r.linked ?? 0) > 0).length;
    return { summary: `${plural(started.people.filter(r => r.created).length, 'new profile')} made${linked ? ` (${linked} linked to probable duplicates)` : ''}`
        + (workspaceId ? `, ${plural(started.people.filter(r => r.project === 'added' || r.project === 'already_member').length, 'person', 'people')} in the project` : ' in the library (no project)')
        + `${started.people.some(r => r.project === 'with_tape') ? ` (${started.people.filter(r => r.project === 'with_tape').length} join when their tape is scanned)` : ''}. `
        + `${plural(open, 'file')} ready to send${problems.length ? `, ${plural(problems.length, 'file')} cannot go (see problems)` : ''}.`
        + (more ? ` ${plural(pending.length, 'file')} still to reserve: call bring_in_cast start again with the same body.` : ' Now run the upload command, then call bring_in_cast {step: "finish"}.'),
      status: more ? 'reserving' : 'ready_to_send', ticket_id: tid, batch_id: batchId, more, reserved_now: next,
      people: started.people.map(r => ({ ref: r.ref, candidate_id: r.candidate_id, created: r.created, project: r.project, ...(r.linked ? { linked: r.linked } : {}), ...(r.error ? { error: r.error.message } : {}) })),
      problems: problems.slice(0, 50).map(t => ({ path: t.path, status: t.status, message: t.message ?? null })),
      upload_command: more ? null : scriptCommand(ctx, 'upload', '<the ticket>'),
      next_actions: [more ? { tool: 'bring_in_cast', arguments: { workspace_id: where, body: { ...body } }, why: 'More files to reserve.' }
        : { tool: 'bring_in_cast', arguments: { workspace_id: where, body: { step: 'finish', ticket_id: tid } }, why: 'After the upload command has finished.' }] as NextAction[] };
  }

  if (step === 'finish') {
    if (!ticket.batch_id) invalid('Run bring_in_cast {step: "start"} first.');
    const batchId = ticket.batch_id!;
    const open = [...targets.values()].filter(t => t.status === 'open' || t.status === 'not_sent');
    const pending: IntakeTarget[] = [];
    await mapLimit(open, 6, async target => {
      if (now() - began > CALL_BUDGET_MS) { pending.push(target); return; }
      try {
        if (target.kind === 'tape') {
          const file = listing!.files.find(f => f.path === target.path)!;
          const done = (await ctx.call<{ processing_job_id: string | null }>('complete_upload', { upload_id: target.upload_id, idempotency_key: castIntakeKey(batchId, `${target.path}\u0000${target.upload_id}`, 'tape-complete'),
            body: { actual_size_bytes: file.size, start_processing: true, ...(file.sha256 ? { sha256: file.sha256 } : {}) } })).data;
          targets.set(target.path, { ...target, status: 'done', job_id: done.processing_job_id ?? null, tus: undefined, message: undefined });
        } else {
          await intake.completePhoto(target.upload_id!, castIntakeKey(batchId, `${target.path}\u0000${target.upload_id}`, 'photo-complete'));
          targets.set(target.path, { ...target, status: 'done', photo: undefined, message: undefined });
        }
      } catch (error) {
        const notYet = error instanceof DomainError && ['UPLOAD_INCOMPLETE', 'UPLOAD_NOT_OPEN'].includes(error.code) || error instanceof DomainError && error.status === 409;
        targets.set(target.path, { ...target, status: notYet ? 'not_sent' : 'failed', message: error instanceof Error ? error.message : 'Could not finish.' });
      }
    });
    const list = [...targets.values()];
    const left = list.filter(t => t.status === 'open' || t.status === 'not_sent');
    const finished = !pending.length && !left.length;
    // Files of reservations that expired before they were sent are removed (never anything completed or still open).
    if (finished) await intake.cleanLeftovers?.().catch(() => undefined);
    await intake.saveTicket(tid, { status: finished ? 'finished' : 'started', batch_id: batchId, targets: list });
    const tapes = list.filter(t => t.kind === 'tape' && t.status === 'done'); const photos = list.filter(t => t.kind === 'photo' && t.status === 'done');
    const failed = list.filter(t => t.status === 'failed');
    return { summary: `${plural(tapes.length, 'tape')} sent and queued for scanning, ${plural(photos.length, 'photo')} added to profiles.`
        + (pending.length ? ` ${plural(pending.length, 'file')} still to finish: call finish again.` : '')
        + (left.length && !pending.length ? ` ${plural(left.length, 'file')} not sent yet: run the upload command again, then finish.` : '')
        + (failed.length ? ` ${plural(failed.length, 'file')} failed (see problems).` : ''),
      status: finished ? 'finished' : 'finishing', ticket_id: tid, batch_id: batchId, more: pending.length > 0,
      job_ids: tapes.map(t => t.job_id).filter(Boolean).slice(0, 100),
      problems: [...failed, ...left].slice(0, 50).map(t => ({ path: t.path, status: t.status, message: t.message ?? null })),
      next_actions: [{ tool: 'cast_intake_status', arguments: { batch_id: batchId }, why: workspaceId ? 'Follow the tape scans; new people appear in the project when their tape is processed.' : 'Follow the tape scans; new tapes appear on the profiles when they are processed.' }] as NextAction[] };
  }
  return invalid('step is ticket, start, finish or cancel.');
}

/** A batch's uploads and each tape's scan. */
export async function castIntakeStatus(ctx: JourneyContext, batchId: string) {
  if (!UUID.test(batchId)) invalid('batch_id is the id bring_in_cast returned.');
  const status = await ports(ctx).status(batchId);
  const by = (state: string) => status.tapes.filter(t => (t.job_status ?? t.status) === state).length;
  const scanned = by('succeeded'); const running = status.tapes.length - scanned - by('failed') - by('cancelled');
  const failed = status.tapes.filter(t => t.job_status === 'failed');
  return { summary: `${plural(status.tapes.length, 'tape')}: ${scanned} scanned, ${running} still processing${failed.length ? `, ${failed.length} failed` : ''}. `
      + `${plural(status.photos.filter(p => p.status === 'completed').length, 'photo')} added.`,
    batch_id: batchId, done: running === 0,
    tapes: status.tapes.map(t => ({ filename: t.filename, candidate_id: t.candidate_id, status: t.job_status ?? t.status, error_code: t.error_code })),
    photos: { added: status.photos.filter(p => p.status === 'completed').length, open: status.photos.filter(p => p.status === 'open').length },
    next_actions: (running ? [{ tool: 'cast_intake_status', arguments: { batch_id: batchId }, why: 'Check again in a minute.' }] : []) as NextAction[] };
}
