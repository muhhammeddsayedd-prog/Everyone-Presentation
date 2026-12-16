// Cycle 14 (picture): set_picture zoom and head_to_chest, view_person framing. Synthetic data only.
import test from 'node:test';
import { slotsBulkFrom } from './slots-bulk-fake.ts';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import type { JourneyContext, OperationCall } from '../../apps/web/lib/journey/context.ts';
import { setPicture as setPictureFromCasting } from '../../apps/web/lib/journey/writes-casting.ts';
import { pictureFraming, setPicture, setPictures } from '../../apps/web/lib/journey/picture.ts';
import { contactSheet, viewPerson } from '../../apps/web/lib/journey/people.ts';
import { cropFromSubject, FRAMING_PRESETS } from '../../packages/domain/src/framing-presets.ts';
import { validateOperationInput } from '../../apps/web/lib/mcp.ts';
import { assertOperationInput } from './journey-contract.ts';

const KEY = 'journey-key-0123456789'; const W = 'workspace-1';
type Handler = (input: Record<string, unknown>) => unknown;
function fake(handlers: Record<string, Handler>, images?: JourneyContext['images']) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => {
    calls.push({ name, input });
    assertOperationInput(name, input);
    const handler = handlers[name] ?? (name === 'cast_slots_bulk' && handlers.cast_slot_bulk ? slotsBulkFrom(handlers.cast_slot_bulk as never, single => calls.push({ name: 'cast_slot_bulk', input: single })) : undefined);
    if (!handler) throw new Error(`unexpected operation ${name}`);
    const value = handler(input) as { data?: unknown };
    return (value && typeof value === 'object' && 'data' in value ? value : { data: value, page: { next_cursor: null } }) as never;
  };
  const ctx: JourneyContext = { call, images: images ?? { photo: async () => new Uint8Array(), media: async () => new Uint8Array() } };
  return { ctx, calls };
}
const pinned = (crop: unknown = null) => ({ id: 'wc1', candidate_id: 'c1', row_version: 4, portrait_asset_id: 'asset-1', portrait_source: 'frame', portrait_crop: crop, media_selection_state: 'pinned' });
const FACE = [470, 200, 60, 80] as [number, number, number, number]; const EYES = [[485, 230], [515, 230]] as [[number, number], [number, number]];
const framing = (status: 'found' | 'none' | 'pending', enabled = true, asset = 'asset-1') => ({ enabled, detector_version: 'portrait-subject.v1', portraits: 1, framed: status === 'found' ? 1 : 0,
  no_face: status === 'none' ? 1 : 0, pending: status === 'pending' ? 1 : 0, queued_jobs: 0,
  subjects: [{ asset_id: asset, status, width: 1280, height: 720, face: status === 'found' ? FACE : null, eyes: status === 'found' ? EYES : null }] });
const updates = (calls: { name: string; input: Record<string, unknown> }[]) => calls.filter(row => row.name === 'update_workspace_candidate').map(row => row.input.body as Record<string, unknown>);

test('set_picture is still exported from writes-casting (the HTTP route and older imports keep working)', () => {
  assert.equal(setPictureFromCasting, setPicture);
});

test('set_picture zooms the current picture with a crop alone', async () => {
  const { ctx, calls } = fake({ list_workspace_candidates: () => [pinned()], update_workspace_candidate: () => ({ ...pinned(), row_version: 5 }) });
  const result = await setPicture(ctx, W, { candidate_id: 'c1', crop: { focal_x: 0.5, focal_y: 0.3, zoom: 2.5 } }, KEY);
  assert.equal(result.status, 'pinned');
  assert.deepEqual(updates(calls), [{ row_version: 4, portrait_asset_id: 'asset-1', portrait_source: 'frame', media_selection_state: 'pinned', portrait_crop: { focal_x: 0.5, focal_y: 0.3, zoom: 2.5 } }]);
  assert.match(result.summary, /zoom 2\.5/u);
  // 'auto' goes back to automatic framing.
  const auto = fake({ list_workspace_candidates: () => [pinned({ focal_x: 0.5, focal_y: 0.3, zoom: 2.5 })], update_workspace_candidate: () => pinned() });
  await setPicture(auto.ctx, W, { candidate_id: 'c1', crop: 'auto' }, KEY);
  assert.equal(updates(auto.calls)[0].portrait_crop, null);
});

test('set_picture refuses crops it cannot draw, with words that say what is allowed', async () => {
  const { ctx } = fake({ list_workspace_candidates: () => [pinned()], update_workspace_candidate: () => pinned() });
  for (const crop of [{ focal_x: 0.5, focal_y: 0.5, zoom: 5 }, { focal_x: 1.2, focal_y: 0.5 }, { focal_x: 0.5, focal_y: 0.5, x: 3 }, 'tight', null, [1, 2]])
    await assert.rejects(setPicture(ctx, W, { candidate_id: 'c1', crop }, KEY), (error: { code: string; message: string }) => error.code === 'VALIDATION_FAILED' && /crop/u.test(error.message));
  const nothing = fake({ list_workspace_candidates: () => [{ ...pinned(), portrait_asset_id: null, portrait_source: null, media_selection_state: 'unset' }] });
  await assert.rejects(setPicture(nothing.ctx, W, { candidate_id: 'c1', crop: { focal_x: 0.5, focal_y: 0.5, zoom: 2 } }, KEY), /no picture chosen/u);
  await assert.rejects(setPicture(ctx, W, { candidate_id: 'c1' }, KEY), /Choose a picture/u);
});

test('set_picture head_to_chest stores the crop computed from the detected face', async () => {
  const { ctx, calls } = fake({ list_workspace_candidates: () => [pinned()], request_portrait_framing: () => framing('found'), update_workspace_candidate: () => pinned() });
  const result = await setPicture(ctx, W, { candidate_id: 'c1', crop: 'head_to_chest' }, KEY);
  const expected = cropFromSubject(FRAMING_PRESETS.head_to_chest, FACE, EYES, 1280, 720);
  assert.equal(result.status, 'pinned'); assert.ok(expected.zoom > 2);
  assert.deepEqual(updates(calls), [{ row_version: 4, portrait_asset_id: 'asset-1', portrait_source: 'frame', media_selection_state: 'pinned', portrait_crop: expected }]);
  assert.deepEqual(result.picture, { kind: 'frame', asset_id: 'asset-1', crop: expected, framing: 'manual', preset: 'head_to_chest', limits: [] });
  assert.match(result.summary, /head to chest/u);
});

test('set_picture head_to_chest with a new picture pins it first, then crops with the new row version', async () => {
  let version = 4;
  const { ctx, calls } = fake({ list_workspace_candidates: () => [pinned()], list_candidate_photos: () => [{ id: 'ph1', position: 1, cover: true, asset_id: 'photo-asset', thumb_asset_id: 't1' }],
    request_portrait_framing: () => framing('found', true, 'photo-asset'), update_workspace_candidate: () => ({ ...pinned(), row_version: ++version }) });
  const result = await setPicture(ctx, W, { candidate_id: 'c1', photo_id: 'ph1', crop: 'head_to_chest' }, KEY);
  assert.equal(result.status, 'pinned');
  const [first, second] = updates(calls);
  assert.deepEqual(first, { row_version: 4, portrait_asset_id: 'photo-asset', portrait_source: 'photo', media_selection_state: 'pinned', portrait_crop: null });
  assert.equal(second.row_version, 5); assert.deepEqual(second.portrait_crop, cropFromSubject(FRAMING_PRESETS.head_to_chest, FACE, EYES, 1280, 720));
  const keys = calls.filter(row => row.name === 'update_workspace_candidate').map(row => row.input.idempotency_key);
  assert.notEqual(keys[0], keys[1]);
});

test('set_picture head_to_chest without a usable face says so (switched off, no face, unreadable) and suggests a manual crop', async () => {
  for (const [status, enabled, expected, words] of [['pending', false, 'framing_pending', /switched off/u], ['none', true, 'no_face', /no face was found/u]] as const) {
    const { ctx, calls } = fake({ list_workspace_candidates: () => [pinned()], request_portrait_framing: () => framing(status, enabled), update_workspace_candidate: () => pinned() });
    const result = await setPicture(ctx, W, { candidate_id: 'c1', crop: 'head_to_chest' }, KEY);
    assert.equal(result.status, expected); assert.match(result.summary, words); assert.match(result.summary, /manual crop/u);
    assert.equal(updates(calls).length, 0, 'nothing is written when the picture is unchanged');
    assert.equal(result.next_actions[0].tool, 'set_picture'); assert.equal(result.job_id, null);
  }
  // When framing cannot be read at all, it says so rather than guessing.
  const unreadable = fake({ list_workspace_candidates: () => [pinned()], update_workspace_candidate: () => pinned() });
  const result = await setPicture(unreadable.ctx, W, { candidate_id: 'c1', crop: 'head_to_chest' }, KEY);
  assert.equal(result.status, 'framing_pending'); assert.match(result.summary, /could not be read/u);
});

// c19 (S4): a pending picture names its detecting job; after 60 s (or with no job) it is framed by default.
const JOB = '50000000-0000-4000-8000-000000000001'; const T0 = Date.parse('2026-12-16T10:40:00.000Z');
const waiting = (job: { id: string; status: 'queued' | 'running'; created_at: string } | null, asset = 'asset-1') => {
  const value = framing('pending', true, asset); return { ...value, subjects: value.subjects.map(row => ({ ...row, job })) };
};
function timed(handlers: Record<string, Handler>, at: number) { const made = fake(handlers); made.ctx.now = () => at; return made; }

test('set_picture head_to_chest returns the face-detection job to wait on while detection is younger than 60 s', async () => {
  const { ctx, calls } = timed({ list_workspace_candidates: () => [pinned()], request_portrait_framing: () => waiting({ id: JOB, status: 'queued', created_at: new Date(T0).toISOString() }),
    update_workspace_candidate: () => pinned() }, T0 + 20_000);
  const result = await setPicture(ctx, W, { candidate_id: 'c1', crop: 'head_to_chest' }, KEY);
  assert.equal(result.status, 'framing_pending'); assert.equal(result.job_id, JOB);
  assert.deepEqual(result.next_actions[0], { tool: 'wait_for_job', arguments: { job_id: JOB }, why: result.next_actions[0].why });
  assert.match(result.summary, /at most 40 s more/u); assert.match(result.summary, /default crop/u);
  assert.equal(updates(calls).length, 0, 'the unchanged picture is not written while detection runs');
  // A new picture is pinned first (so detection is queued for it) and the job is returned for it.
  let version = 4;
  const fresh = timed({ list_workspace_candidates: () => [pinned()], list_candidate_photos: () => [{ id: 'ph1', position: 1, cover: true, asset_id: 'photo-asset', thumb_asset_id: 't1' }],
    request_portrait_framing: () => waiting({ id: JOB, status: 'running', created_at: new Date(T0).toISOString() }, 'photo-asset'), update_workspace_candidate: () => ({ ...pinned(), row_version: ++version }) }, T0 + 1_000);
  const pinnedFirst = await setPicture(fresh.ctx, W, { candidate_id: 'c1', photo_id: 'ph1', crop: 'head_to_chest' }, KEY);
  assert.equal(pinnedFirst.job_id, JOB); assert.equal(updates(fresh.calls).length, 1); assert.equal(updates(fresh.calls)[0].portrait_crop, null);
  assert.match(pinnedFirst.summary, /running/u);
});

test('set_picture head_to_chest frames by default after 60 s without detection, and says automatic framing will refine it', async () => {
  const { ctx, calls } = timed({ list_workspace_candidates: () => [pinned()], request_portrait_framing: () => waiting({ id: JOB, status: 'queued', created_at: new Date(T0).toISOString() }),
    update_workspace_candidate: () => pinned() }, T0 + 60_000);
  const result = await setPicture(ctx, W, { candidate_id: 'c1', crop: 'head_to_chest' }, KEY);
  assert.equal(result.status, 'pinned'); assert.equal(result.job_id, JOB);
  assert.deepEqual(updates(calls), [{ row_version: 4, portrait_asset_id: 'asset-1', portrait_source: 'frame', media_selection_state: 'pinned', portrait_crop: { focal_x: 0.5, focal_y: 0.32, zoom: 1.6 } }]);
  assert.match(result.summary, /framed by default/u); assert.match(result.summary, /refine/u); assert.match(result.summary, /60 s/u);
  assert.deepEqual(result.picture, { kind: 'frame', asset_id: 'asset-1', crop: { focal_x: 0.5, focal_y: 0.32, zoom: 1.6 }, framing: 'manual', preset: 'head_to_chest_default', limits: [] });
  assert.equal(result.next_actions[0].tool, 'wait_for_job');
  // Nothing detecting the face (no job named, e.g. a database before m85 or a recent failure): default at once.
  const none = timed({ list_workspace_candidates: () => [pinned()], request_portrait_framing: () => waiting(null), update_workspace_candidate: () => pinned() }, T0);
  const now = await setPicture(none.ctx, W, { candidate_id: 'c1', crop: 'head_to_chest' }, KEY);
  assert.equal(now.status, 'pinned'); assert.equal(now.job_id, null); assert.match(now.summary, /nothing is detecting/u);
  const legacy = timed({ list_workspace_candidates: () => [pinned()], request_portrait_framing: () => framing('pending'), update_workspace_candidate: () => pinned() }, T0);
  assert.equal((await setPicture(legacy.ctx, W, { candidate_id: 'c1', crop: 'head_to_chest' }, KEY)).status, 'pinned');
  // Once the face is found, head_to_chest replaces the default crop.
  const later = timed({ list_workspace_candidates: () => [pinned({ focal_x: 0.5, focal_y: 0.32, zoom: 1.6 })], request_portrait_framing: () => framing('found'), update_workspace_candidate: () => pinned() }, T0 + 90_000);
  const refined = await setPicture(later.ctx, W, { candidate_id: 'c1', crop: 'head_to_chest' }, KEY);
  assert.equal(refined.status, 'pinned'); assert.deepEqual(updates(later.calls)[0].portrait_crop, cropFromSubject(FRAMING_PRESETS.head_to_chest, FACE, EYES, 1280, 720));
});

test('a library picture whose face is already known is framed head to chest at once, with no job', async () => {
  const { ctx, calls } = timed({ list_workspace_candidates: () => [pinned()], list_candidate_photos: () => [{ id: 'ph1', position: 1, cover: true, asset_id: 'photo-asset', thumb_asset_id: 't1' }],
    request_portrait_framing: () => framing('found', true, 'photo-asset'), update_workspace_candidate: () => pinned() }, T0);
  const result = await setPicture(ctx, W, { candidate_id: 'c1', use: 'library', crop: 'head_to_chest' }, KEY);
  assert.equal(result.status, 'pinned'); assert.equal(result.job_id, null); assert.equal(calls.filter(row => row.name === 'request_portrait_framing').length, 1);
  assert.deepEqual(updates(calls).at(-1)!.portrait_crop, cropFromSubject(FRAMING_PRESETS.head_to_chest, FACE, EYES, 1280, 720));
});

test('set_picture for many people names the face-detection job to wait on and counts those pictures as set', async () => {
  const pool = ['c1', 'c2'].map((id, n) => ({ ...pinned(), id: `wc${n}`, candidate_id: id, portrait_asset_id: `asset-${n + 1}` }));
  const subjects = { ...framing('pending'), portraits: 2, pending: 2, subjects: [1, 2].map(n => ({ asset_id: `asset-${n}`, status: 'pending', width: 1280, height: 720, face: null, eyes: null,
    job: { id: JOB, status: 'queued', created_at: new Date(T0).toISOString() } })) };
  const { ctx } = timed({ list_workspace_candidates: () => pool, request_portrait_framing: () => subjects, update_workspace_candidate: () => pinned() }, T0 + 5_000);
  const result = await setPictures(ctx, W, { pictures: [{ candidate_id: 'c1', crop: 'head_to_chest' }, { candidate_id: 'c2', crop: 'head_to_chest' }] }, KEY);
  assert.equal(result.status, 'pending'); assert.match(result.summary, /2 waiting for face detection/u); assert.doesNotMatch(result.summary, /not set/u);
  assert.deepEqual(result.results.map(row => row.job_id), [JOB, JOB]);
  assert.deepEqual(result.next_actions[0].arguments, { job_id: JOB });
});

test('view_person reports the picture zoom and where the framing comes from', async () => {
  const handlers: Record<string, Handler> = {
    get_candidate: () => ({ id: 'c1', facts: { name: 'Synthetic', age_or_range: null, stated_gender: null, city: null, languages: [] }, review_status: 'unreviewed', possible_duplicate: false, row_version: 1 }),
    get_candidate_profile: () => ({ fields: [] }), list_candidate_photos: () => [], get_candidate_media: () => [],
  };
  const manual = await viewPerson(fake({ ...handlers, list_workspace_candidates: () => [pinned({ focal_x: 0.2, focal_y: 0.3, zoom: 2 })] }).ctx, { candidate_id: 'c1', workspace_id: W });
  assert.deepEqual(manual.picture, { kind: 'frame', asset_id: 'asset-1', crop: { focal_x: 0.2, focal_y: 0.3, zoom: 2 }, framing: 'manual', framing_note: manual.picture!.framing_note });
  const auto = await viewPerson(fake({ ...handlers, list_workspace_candidates: () => [pinned()], request_portrait_framing: () => framing('found') }).ctx, { candidate_id: 'c1', workspace_id: W });
  assert.equal(auto.picture!.framing, 'auto'); assert.deepEqual(auto.picture!.crop, cropFromSubject(FRAMING_PRESETS.head_and_shoulders, FACE, EYES, 1280, 720));
  const pending = await viewPerson(fake({ ...handlers, list_workspace_candidates: () => [pinned()], request_portrait_framing: () => framing('pending') }).ctx, { candidate_id: 'c1', workspace_id: W });
  assert.equal(pending.picture!.framing, 'pending'); assert.deepEqual(pending.picture!.crop, { focal_x: 0.5, focal_y: 0.4, zoom: 1 });
  const noFace = await viewPerson(fake({ ...handlers, list_workspace_candidates: () => [pinned()], request_portrait_framing: () => framing('none') }).ctx, { candidate_id: 'c1', workspace_id: W });
  assert.equal(noFace.picture!.framing, 'no_face');
  // A viewer who may not request framing still gets the picture, with the framing marked unknown.
  const viewer = await viewPerson(fake({ ...handlers, list_workspace_candidates: () => [pinned()] }).ctx, { candidate_id: 'c1', workspace_id: W });
  assert.equal(viewer.picture!.framing, 'unknown');
  assert.deepEqual(pictureFraming(null, null).framing, 'not_chosen');
});

test('contact_sheet asks for framing once and draws each pinned picture with the slide crop', async () => {
  const red = await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#aa3300' } }).jpeg().toBuffer();
  const { ctx, calls } = fake({
    list_workspace_candidates: () => [pinned(), { ...pinned({ focal_x: 0, focal_y: 0, zoom: 3 }), id: 'wc2', candidate_id: 'c2', portrait_asset_id: 'asset-2' }],
    request_portrait_framing: () => framing('found'),
    get_candidate: input => ({ id: input.candidate_id, facts: { name: `Person ${input.candidate_id}`, age_or_range: null, stated_gender: null, city: null, languages: [] }, review_status: 'unreviewed', possible_duplicate: false, row_version: 1 }),
  }, { photo: async () => red, media: async () => red });
  const sheet = await contactSheet(ctx, { workspace_id: W, candidate_ids: ['c1', 'c2'] });
  assert.equal(calls.filter(row => row.name === 'request_portrait_framing').length, 1);
  assert.ok(sheet.image && sheet.image.height > sheet.image.width / 2, 'tiles are slide-shaped portraits');
});

test('the set_picture contract accepts head_to_chest and a zoom, and refuses a zoom above 4', () => {
  const ok = (crop: unknown) => validateOperationInput('set_picture', { workspace_id: W, idempotency_key: KEY, body: { candidate_id: 'c1', crop } }).ok;
  assert.ok(ok('head_to_chest')); assert.ok(ok('auto')); assert.ok(ok({ focal_x: 0.5, focal_y: 0.3, zoom: 2 }));
  assert.equal(ok({ focal_x: 0.5, focal_y: 0.3, zoom: 5 }), false); assert.equal(ok('tight'), false); assert.equal(ok({ focal_x: 0.5, focal_y: 0.3, rect: 1 }), false);
});

// Cycle 15 (A1): pictures for many people in one call.
test('set_picture with pictures reads the project once, keys each person, saves the rest when one fails, and replays on retry', async () => {
  const people = ['c1', 'c2', 'c3'];
  const pool = people.map((id, n) => ({ id: `wc${n + 1}`, candidate_id: id, row_version: 1, portrait_asset_id: null, portrait_source: null, portrait_crop: null, media_selection_state: 'library' }));
  const keys = new Map<string, string>();
  const { ctx, calls } = fake({ list_workspace_candidates: () => pool,
    list_candidate_photos: input => [{ id: `photo-${String(input.candidate_id)}`, asset_id: `asset-${String(input.candidate_id)}` }],
    update_workspace_candidate: input => {
      if (input.workspace_candidate_id === 'wc2' && !keys.has('wc2-failed')) { keys.set('wc2-failed', 'x'); throw new Error('network'); }
      keys.set(String(input.workspace_candidate_id), String(input.idempotency_key)); return { row_version: 2 }; } });
  const body = { pictures: people.map(id => ({ candidate_id: id, photo_id: `photo-${id}` })) };
  const first = await setPictures(ctx, W, body, KEY);
  assert.equal(calls.filter(row => row.name === 'list_workspace_candidates').length, 1, 'the project people are read once');
  assert.deepEqual(first.results.map(row => row.status), ['pinned', 'failed', 'pinned']);
  assert.equal(first.status, 'partial'); assert.match(first.summary, /2 of 3 pictures set/u);
  const keyOf = new Map(keys);
  const again = await setPictures(ctx, W, body, KEY);
  assert.deepEqual(again.results.map(row => row.status), ['pinned', 'pinned', 'pinned']);
  assert.equal(keys.get('wc1'), keyOf.get('wc1'), 'a retry sends the same key for a person already done (the database replays it)');
  assert.notEqual(keys.get('wc1'), keys.get('wc3'), 'each person has their own key');
  await assert.rejects(setPictures(ctx, W, { pictures: [{ candidate_id: 'c1', photo_id: 'p' }, { candidate_id: 'c1', photo_id: 'q' }] }, KEY), /Each person appears once/u);
  await assert.rejects(setPictures(ctx, W, { pictures: [{ candidate_id: 'nobody', photo_id: 'p' }] }, KEY), /Not in this presentation/u);
  await assert.rejects(setPictures(ctx, W, { pictures: [{ candidate_id: 'c1', photo_id: 'p' }], candidate_id: 'c2' }, KEY), /not both/u);
});

// Cycle 15: use: library gives each person their library picture without reading them first (cover photo, else the
// first photo, else the first tape frame), so "everyone's usual picture" is one call.
test('set_picture use: library takes the cover photo, else the first photo, else a tape frame, and says when there is none', async () => {
  const pool = ['c1', 'c2', 'c3', 'c4'].map((id, n) => ({ id: `wc${n + 1}`, candidate_id: id, row_version: 1, portrait_asset_id: null, portrait_source: null, portrait_crop: null, media_selection_state: 'library' }));
  const photos: Record<string, unknown[]> = { c1: [{ id: 'p1a', asset_id: 'a-second', position: 2 }, { id: 'p1b', asset_id: 'a-cover', position: 3, cover: true }], c2: [{ id: 'p2b', asset_id: 'a-later', position: 2 }, { id: 'p2a', asset_id: 'a-first', position: 1 }], c3: [], c4: [] };
  const media: Record<string, unknown[]> = { c3: [{ id: 'm3', source_asset_id: 's', available_frames: [{ asset_id: 'f3', timestamp_ms: 900 }] }], c4: [] };
  const { ctx, calls } = fake({ list_workspace_candidates: () => pool, list_candidate_photos: input => photos[String(input.candidate_id)] ?? [],
    get_candidate_media: input => media[String(input.candidate_id)] ?? [], update_workspace_candidate: () => ({ row_version: 2 }) });
  const result = await setPictures(ctx, W, { pictures: ['c1', 'c2', 'c3', 'c4'].map(id => ({ candidate_id: id, use: 'library' })) }, KEY);
  assert.deepEqual(result.results.map(row => row.status), ['pinned', 'pinned', 'pinned', 'refused']);
  const chosen = updates(calls).map(body => [body.portrait_asset_id, body.portrait_source]);
  assert.deepEqual(chosen, [['a-cover', 'photo'], ['a-first', 'photo'], ['f3', 'frame']]);
  assert.match(result.results[3].summary, /no photo and no tape frame/u);
  await assert.rejects(setPicture(ctx, W, { candidate_id: 'c1', use: 'library', photo_id: 'p1a' }, KEY), /Choose one/u);
});
