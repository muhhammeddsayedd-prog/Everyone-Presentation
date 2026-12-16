import { cropFromSubject, FRAMING_PRESETS, framingFromSubject, parsePortraitCrop, DomainError, type FramingPresetLimit, type PortraitCrop, type PortraitSubject } from '@eps/domain';
import { invalid, listAll, listUnpaged, mapLimit, type JourneyContext, type NextAction } from './context';
import { requireKey, stepKey } from './writes-common';

/**
 * A person's presentation picture and its framing (cycle 14).
 *
 * A crop is { focal_x, focal_y, zoom }: zoom 1 shows the whole picture as far as the portrait frame's shape allows,
 * zoom 2 is twice as close, up to 4; focal places the frame like CSS object-position (0 = left/top edge, 1 = right/bottom).
 * The slide editor, the PDF and PowerPoint all draw it with the template's single cropRect rule. With no crop the slide
 * uses automatic framing from the detected face (head and shoulders), or the default focus when no face is known.
 */

interface PoolRow { id: string; candidate_id: string; row_version: number; portrait_asset_id?: string | null; portrait_source?: 'frame' | 'photo' | null;
  portrait_crop?: PortraitCrop | null; media_selection_state?: string }
interface Photo { id: string; asset_id: string }
interface Media { id: string; source_asset_id: string; available_frames: { asset_id: string; timestamp_ms: number }[] }
interface Job { status: string; error: { message: string } | null }
interface FramingRead { enabled: boolean; subjects: PortraitSubject[] }

/** How the slide frames a person's picture: their own crop, automatic from the detected face, waiting for face
 * detection, no face found, or no picture chosen for this presentation. `unknown` when framing could not be read. */
export type FramingSource = 'manual' | 'auto' | 'pending' | 'no_face' | 'not_chosen' | 'unknown';
export interface PictureFraming { framing: FramingSource; crop: Required<PortraitCrop> | null; framing_note: string }

/** The face geometry of the project's pinned pictures (the same read the app makes when a presentation opens; it also
 * queues detection where it is missing). Null when it cannot be read (for example the acting person may only view). */
export async function readFraming(ctx: JourneyContext, workspaceId: string): Promise<FramingRead | null> {
  try {
    const data = (await ctx.call<{ enabled?: boolean; subjects?: PortraitSubject[] }>('request_portrait_framing', { workspace_id: workspaceId })).data;
    return { enabled: Boolean(data?.enabled), subjects: Array.isArray(data?.subjects) ? data.subjects : [] };
  } catch { return null; }
}

const DEFAULT_CROP: Required<PortraitCrop> = { focal_x: 0.5, focal_y: 0.4, zoom: 1 };
/** c19 (S4): how long set_picture head_to_chest lets face detection run before it frames the picture by default. */
export const HEAD_TO_CHEST_WAIT_MS = 60_000;
/** c19 (S4): the default head-to-chest crop used when the face is not detected in time (a typical tape/portrait). */
export const HEAD_TO_CHEST_DEFAULT: Required<PortraitCrop> = { focal_x: 0.5, focal_y: 0.32, zoom: 1.6 };
const fullCrop = (crop: PortraitCrop): Required<PortraitCrop> => ({ focal_x: crop.focal_x, focal_y: crop.focal_y, zoom: crop.zoom ?? 1 });

/** The framing the slide uses for this person's pinned picture, as a crop an agent can read and adjust. */
export function pictureFraming(row: Pick<PoolRow, 'portrait_asset_id' | 'portrait_crop' | 'media_selection_state'> | null | undefined, framing: FramingRead | null): PictureFraming {
  if (!row?.portrait_asset_id || row.media_selection_state === 'intentionally_empty')
    return { framing: 'not_chosen', crop: null, framing_note: 'No picture is chosen for this presentation yet; choose one with set_picture.' };
  if (row.portrait_crop) return { framing: 'manual', crop: fullCrop(row.portrait_crop), framing_note: 'A crop was chosen for this person (set_picture crop).' };
  if (!framing) return { framing: 'unknown', crop: null, framing_note: 'The automatic framing could not be read; a manual crop always works.' };
  const subject = framing.subjects.find(item => item.asset_id === row.portrait_asset_id);
  if (subject?.status === 'found' && subject.face) {
    const crop = cropFromSubject(FRAMING_PRESETS.head_and_shoulders, subject.face, subject.eyes, subject.width, subject.height);
    return { framing: 'auto', crop, framing_note: 'Framed automatically from the detected face (head and shoulders). set_picture crop head_to_chest shows more of the body.' };
  }
  if (subject?.status === 'none') return { framing: 'no_face', crop: DEFAULT_CROP, framing_note: 'No face was found in this picture, so the slide uses the default focus. Set a manual crop if needed.' };
  return { framing: 'pending', crop: DEFAULT_CROP, framing_note: framing.enabled ? 'Face detection has not finished for this picture, so the slide uses the default focus for now. Set a manual crop if it cannot wait.'
    : 'Face detection is switched off, so the slide uses the default focus. Set a manual crop to frame it.' };
}

const LIMIT_WORDS: Record<FramingPresetLimit, string> = { close: 'the person already fills the picture, so it cannot show more of them',
  low_resolution: 'the face is small in a small picture, so it stops before the picture gets blurry', edge: 'the face is near the picture\'s edge, so it is not centred' };

type CropChoice = { kind: 'auto' } | { kind: 'preset'; name: 'head_to_chest' } | { kind: 'manual'; crop: PortraitCrop };
function cropChoice(value: unknown): CropChoice | undefined {
  if (value === undefined) return undefined;
  if (value === 'auto') return { kind: 'auto' };
  if (value === 'head_to_chest') return { kind: 'preset', name: 'head_to_chest' };
  if (typeof value === 'string') invalid(`crop "${value}" is not known. Use 'auto', 'head_to_chest' or {focal_x 0–1, focal_y 0–1, zoom 1–4}.`);
  if (value === null) invalid("crop cannot be null; use 'auto' to go back to automatic framing.");
  let crop: PortraitCrop | null;
  try { crop = parsePortraitCrop(value); } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return invalid("crop must be 'auto', 'head_to_chest' or {focal_x, focal_y, zoom}: focal_x and focal_y from 0 to 1 (0.5 = centre), zoom from 1 (the whole picture fits the frame) to 4 (four times closer). No other keys.");
  }
  return { kind: 'manual', crop: crop! };
}

/** Choose a person's picture for this presentation (a photo, a frame, or a moment in a tape, extracted first) and/or how
 * it is framed. With no new picture, the crop applies to the picture already chosen. */
/** Cycle 15 (A1): pictures for many people in one call. */
export const PICTURES_PER_CALL = 30;

export async function setPicture(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  return setOnePicture(ctx, workspaceId, body, idempotencyKey);
}

/** Cycle 15 (A1): one call chooses pictures for up to 30 people. The project's people are read once; each person keeps
 * their own derived key (so a retry replays the ones already done), and 3 are saved at a time. A person whose picture
 * could not be saved is reported on their own row; the others still go ahead. */
export async function setPictures(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  const items = Array.isArray(body.pictures) ? body.pictures : invalid('pictures must be a list of { candidate_id, photo_id | frame_asset_id | candidate_media_id + timestamp_ms, crop }.');
  if (!items.length || items.length > PICTURES_PER_CALL) invalid(`Send 1 to ${PICTURES_PER_CALL} pictures.`);
  if (Object.keys(body).some(field => field !== 'pictures')) invalid("Send either pictures (a list) or one person's candidate_id with its picture, not both.");
  const rows = items.map((item, index) => item && typeof item === 'object' && !Array.isArray(item) && typeof (item as Record<string, unknown>).candidate_id === 'string'
    ? item as Record<string, unknown> : invalid(`pictures[${index}] needs candidate_id.`));
  const ids = rows.map(row => row.candidate_id as string);
  if (new Set(ids).size !== ids.length) invalid('Each person appears once in pictures.');
  rows.forEach((row, index) => { if (row.pictures !== undefined) invalid(`pictures[${index}] cannot hold pictures.`); cropChoice(row.crop); });
  const pool = await listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: workspaceId }, 2000);
  const missing = ids.filter(id => !pool.some(row => row.candidate_id === id));
  if (missing.length) invalid(`Not in this presentation (add them first): ${missing.join(', ')}.`);
  const results = await mapLimit(rows, 3, async row => {
    try {
      const done = await setOnePicture(ctx, workspaceId, row, stepKey(key, 'picture', row.candidate_id as string), pool);
      return { candidate_id: row.candidate_id as string, status: done.status, summary: done.summary, picture: done.picture, job_id: done.job_id };
    } catch (error) {
      if (error instanceof DomainError && error.code === 'VALIDATION_FAILED') return { candidate_id: row.candidate_id as string, status: 'refused', summary: error.message, picture: null, job_id: null };
      return { candidate_id: row.candidate_id as string, status: 'failed', summary: error instanceof DomainError ? error.message : 'This picture could not be saved. Try again.', picture: null, job_id: null,
        code: error instanceof DomainError ? error.code : 'DEPENDENCY_UNAVAILABLE' };
    }
  });
  const count = (status: string) => results.filter(row => row.status === status).length;
  const pending = results.filter(row => row.status === 'pending' && row.job_id);
  // c19 (S4): people whose head_to_chest waits for face detection (their picture is pinned; the crop follows).
  const detecting = results.filter(row => row.status === 'framing_pending' && row.job_id);
  const others = results.length - count('pinned') - pending.length - detecting.length;
  const next_actions: NextAction[] = pending.slice(0, 1).map(row => ({ tool: 'wait_for_job', arguments: { job_id: row.job_id! },
    why: 'Frames are still being extracted: wait, then send the same pictures again with the same idempotency_key (the finished ones replay).' }));
  if (detecting.length) next_actions.push({ tool: 'wait_for_job', arguments: { job_id: detecting[0].job_id! },
    why: `Face detection for ${detecting.length === 1 ? 'this picture' : `${detecting.length} pictures (one job shown; each row names its own)`}: then send those people again with crop head_to_chest and a new idempotency_key. After 60 s they are framed with a default crop.` });
  return { summary: `${count('pinned')} of ${results.length} picture${results.length === 1 ? '' : 's'} set${pending.length ? `, ${pending.length} waiting for a frame` : ''}${detecting.length ? `, ${detecting.length} waiting for face detection (picture set, crop follows)` : ''}${others ? `, ${others} not set (see each row)` : ''}.`,
    status: count('pinned') === results.length ? 'pinned' : pending.length || detecting.length ? 'pending' : 'partial', results, next_actions };
}

async function setOnePicture(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string, knownPool?: PoolRow[]) {
  const key = requireKey(idempotencyKey);
  if (typeof body.candidate_id !== 'string') invalid('candidate_id is required.');
  const choice = cropChoice(body.crop);
  const pool = knownPool ?? await listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: workspaceId }, 2000);
  const person = pool.find(row => row.candidate_id === body.candidate_id) ?? invalid('That person is not in this presentation; add them first.');
  const choices = ['photo_id', 'frame_asset_id', 'timestamp_ms', 'use'].filter(field => body[field] !== undefined);
  if (choices.length > 1) invalid('Choose one: photo_id, frame_asset_id, candidate_media_id with timestamp_ms, or use: library.');
  if (body.use !== undefined && body.use !== 'library') invalid('use is library (their cover photo, else their first photo, else the first frame of a tape).');
  let asset: { id: string; source: 'photo' | 'frame' };
  if (body.use === 'library') {
    // Cycle 15: the person's library picture, so many people can be given their usual picture in one call without
    // reading each one first. Their cover photo, else their first photo, else the first frame of their tapes.
    const photos = await listUnpaged<Photo & { cover?: boolean; position?: number }>(ctx.call, 'list_candidate_photos', { candidate_id: body.candidate_id });
    const photo = photos.find(row => row.cover) ?? [...photos].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0];
    if (photo) asset = { id: photo.asset_id, source: 'photo' };
    else {
      const frame = (await listAll<Media>(ctx.call, 'get_candidate_media', { candidate_id: body.candidate_id })).flatMap(row => row.available_frames)[0];
      asset = frame ? { id: frame.asset_id, source: 'frame' } : invalid('This person has no photo and no tape frame in the library yet: add a photo, or choose a moment in a tape.');
    }
  } else if (!choices.length) {
    if (!choice) invalid('Choose a picture (photo_id, frame_asset_id, or candidate_media_id with timestamp_ms), or send crop to reframe the current one.');
    if (!person.portrait_asset_id || !person.portrait_source || person.media_selection_state !== 'pinned')
      invalid('This person has no picture chosen in this presentation yet, so there is nothing to crop. Choose one first: photo_id, frame_asset_id, or candidate_media_id with timestamp_ms (see contact_sheet candidate_id).');
    asset = { id: person.portrait_asset_id!, source: person.portrait_source! };
  } else if (typeof body.photo_id === 'string') {
    const photo = (await listUnpaged<Photo>(ctx.call, 'list_candidate_photos', { candidate_id: body.candidate_id })).find(row => row.id === body.photo_id) ?? invalid('That photo is not one of this person\'s photos.');
    asset = { id: photo.asset_id, source: 'photo' };
  } else if (typeof body.frame_asset_id === 'string') asset = { id: body.frame_asset_id, source: 'frame' };
  else {
    const at = Number(body.timestamp_ms);
    if (!Number.isInteger(at) || at < 0 || typeof body.candidate_media_id !== 'string') invalid('A moment in a tape needs candidate_media_id and a whole timestamp_ms.');
    const tapes = async () => (await listAll<Media>(ctx.call, 'get_candidate_media', { candidate_id: body.candidate_id })).find(row => row.id === body.candidate_media_id) ?? invalid('That tape is not one of this person\'s tapes.');
    const near = (tape: Media) => tape.available_frames.find(frame => Math.abs(frame.timestamp_ms - at) <= 40);
    let tape = await tapes(); let frame = near(tape);
    if (!frame) {
      const job = (await ctx.call<{ job_id: string }>('extract_candidate_frames', { candidate_media_id: tape.id, idempotency_key: stepKey(key, 'extract', tape.id, at), body: { source_asset_id: tape.source_asset_id, timestamps_ms: [at] } })).data;
      const sleep = ctx.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms))); const now = ctx.now ?? Date.now; const deadline = now() + 40_000;
      let state = (await ctx.call<Job>('get_job', { job_id: job.job_id })).data;
      const ended = (status: string) => ['succeeded', 'failed', 'cancelled', 'waiting_for_input'].includes(status);
      while (!ended(state.status) && now() < deadline) { await sleep(2000); state = (await ctx.call<Job>('get_job', { job_id: job.job_id })).data; }
      if (state.status !== 'succeeded') {
        const stopped = ended(state.status);
        return { summary: stopped ? `The frame could not be extracted (${state.status.replace(/_/g, ' ')}): ${state.error?.message ?? 'no detail given'}.` : 'The frame is still being extracted.', status: stopped ? 'failed' : 'pending',
          job_id: job.job_id, picture: null, next_actions: stopped ? [] : [{ tool: 'wait_for_job', arguments: { job_id: job.job_id }, why: 'Wait for the frame, then call set_picture again with the same arguments and the same idempotency_key.' }] satisfies NextAction[] };
      }
      tape = await tapes(); frame = near(tape) ?? invalid('The extracted frame could not be found at that moment.');
    }
    asset = { id: frame.asset_id, source: 'frame' };
  }
  const view: NextAction = { tool: 'view_person', arguments: { candidate_id: body.candidate_id, workspace_id: workspaceId }, why: 'Look at the chosen picture and its framing.' };
  const write = async (rowVersion: number, crop: PortraitCrop | null, step: string) => (await ctx.call<{ row_version?: number }>('update_workspace_candidate', {
    workspace_candidate_id: person.id, idempotency_key: stepKey(key, step, asset.id),
    body: { row_version: rowVersion, portrait_asset_id: asset.id, portrait_source: asset.source, media_selection_state: 'pinned', portrait_crop: crop } })).data;

  if (choice?.kind !== 'preset') {
    const crop = choice?.kind === 'manual' ? choice.crop : null;
    await write(person.row_version, crop, 'pin');
    const framed = crop ? ` framed at zoom ${crop.zoom ?? 1} around (${crop.focal_x}, ${crop.focal_y})` : ' with automatic framing from the detected face';
    return { summary: `The ${asset.source} is ${choices.length ? 'now' : 'still'} this person's picture in the presentation,${framed}.`, status: 'pinned', job_id: null,
      picture: { kind: asset.source, asset_id: asset.id, crop, framing: crop ? 'manual' : 'auto' }, next_actions: [view] };
  }

  // head_to_chest: computed from the detected face of this exact picture. A new picture is pinned first (with automatic
  // framing) so face detection is queued for it.
  let rowVersion = person.row_version;
  const changed = asset.id !== person.portrait_asset_id || person.media_selection_state !== 'pinned';
  if (changed) {
    const saved = await write(rowVersion, null, 'pin');
    rowVersion = typeof saved?.row_version === 'number' ? saved.row_version
      : (await listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: workspaceId }, 2000)).find(row => row.id === person.id)?.row_version ?? rowVersion;
  }
  const framing = await readFraming(ctx, workspaceId);
  const subject = framing?.subjects.find(item => item.asset_id === asset.id);
  const manual: NextAction = { tool: 'set_picture', arguments: { workspace_id: workspaceId, body: { candidate_id: body.candidate_id, crop: { focal_x: 0.5, focal_y: 0.3, zoom: 1.5 } } },
    why: 'Frame it by hand instead (zoom 1 = whole picture, 2 = twice as close; focal 0.5 = centre). Use a new idempotency_key.' };
  const again: NextAction = { tool: 'set_picture', arguments: { workspace_id: workspaceId, body: { candidate_id: body.candidate_id, crop: 'head_to_chest' } },
    why: 'Ask again once face detection has finished (new idempotency_key).' };
  // c19 (S4): a picture still waiting for detection names the job detecting it, so the caller can wait on it; after
  // HEAD_TO_CHEST_WAIT_MS (or when nothing is detecting it) the picture is framed with a default crop instead of
  // staying "pending" without end, and a later head_to_chest refines it.
  if (framing && framing.enabled && (!subject || subject.status === 'pending')) {
    const job = subject?.job ?? null;
    const now = (ctx.now ?? Date.now)();
    const waited = job ? Math.max(0, now - Date.parse(job.created_at)) : null;
    if (job && waited! < HEAD_TO_CHEST_WAIT_MS) {
      const kept = changed ? `The ${asset.source} is now this person's picture with automatic framing;` : 'The picture is unchanged;';
      return { summary: `${kept} head_to_chest needs the detected face and face detection is ${job.status === 'running' ? 'running' : 'queued'} (job ${job.id}). Wait for that job (at most ${Math.ceil((HEAD_TO_CHEST_WAIT_MS - waited!) / 1000)} s more), then send set_picture crop head_to_chest again: after ${HEAD_TO_CHEST_WAIT_MS / 1000} s it is framed with a default crop.`,
        status: 'framing_pending', job_id: job.id,
        picture: { kind: asset.source, asset_id: asset.id, crop: changed ? null : person.portrait_crop ?? null, framing: changed ? 'auto' : person.portrait_crop ? 'manual' : 'auto' },
        next_actions: [{ tool: 'wait_for_job', arguments: { job_id: job.id }, why: 'Face detection for this picture; then call set_picture crop head_to_chest again with a new idempotency_key.' }, again, manual, view] satisfies NextAction[] };
    }
    await write(rowVersion, HEAD_TO_CHEST_DEFAULT, 'head_to_chest_default');
    const why = job ? `face detection has not finished after ${Math.round(waited! / 1000)} s (job ${job.id} is still ${job.status})` : 'nothing is detecting the face of this picture right now';
    return { summary: `The ${asset.source} is this person's picture, framed by default (focal 0.5/0.32, zoom 1.6) because ${why}. Automatic framing will refine it: once the face is detected, set_picture crop head_to_chest again replaces this default.`,
      status: 'pinned', job_id: job?.id ?? null,
      picture: { kind: asset.source, asset_id: asset.id, crop: HEAD_TO_CHEST_DEFAULT, framing: 'manual', preset: 'head_to_chest_default', limits: [] },
      next_actions: [...(job ? [{ tool: 'wait_for_job', arguments: { job_id: job.id }, why: 'When face detection finishes, send set_picture crop head_to_chest again to refine the default crop.' }] : []), view] satisfies NextAction[] };
  }
  if (!subject || subject.status !== 'found' || !subject.face) {
    const reason = !framing ? 'the face position could not be read'
      : subject?.status === 'none' ? 'no face was found in this picture'
      : 'face detection is switched off';
    const kept = changed ? `The ${asset.source} is now this person's picture with automatic framing, but` : 'The picture is unchanged:';
    return { summary: `${kept} head_to_chest needs the detected face and ${reason}. Set a manual crop {focal_x, focal_y, zoom}.`,
      status: subject?.status === 'none' ? 'no_face' : 'framing_pending', job_id: null,
      picture: { kind: asset.source, asset_id: asset.id, crop: changed ? null : person.portrait_crop ?? null, framing: changed ? 'auto' : person.portrait_crop ? 'manual' : 'auto' },
      next_actions: [manual, view] satisfies NextAction[] };
  }
  const result = framingFromSubject(FRAMING_PRESETS.head_to_chest, subject.face, subject.eyes, subject.width, subject.height);
  await write(rowVersion, result.crop, 'head_to_chest');
  const limits = result.limits.length ? ` As close as the picture allows: ${result.limits.map(limit => LIMIT_WORDS[limit]).join('; ')}.` : '';
  return { summary: `The ${asset.source} is this person's picture, framed head to chest (zoom ${result.crop.zoom}).${limits}`, status: 'pinned', job_id: null,
    picture: { kind: asset.source, asset_id: asset.id, crop: result.crop, framing: 'manual', preset: 'head_to_chest', limits: result.limits }, next_actions: [view] };
}

