import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import type { JobEvent, StageLease } from '@eps/jobs';
import { AUTO_FRAMES, candidateSelect, laplacianVariance, pickAutoFrames, qualityFromRaster, type AutoCandidate } from '../../apps/worker/src/video-auto.ts';
import { parseAutoFramesResult, type AutoFramesOut } from '../../apps/worker/src/video-auto-container.ts';
import { SUBJECT_DETECTOR } from '../../apps/worker/src/portrait-subject.ts';
import { executeFrameStage, type FrameStageOptions } from '../../apps/worker/src/frame-stage-executor.ts';
import type { CandidateStageGateway } from '../../apps/worker/src/candidate-stage-executor.ts';

/* Package J: background "Auto" frames. Synthetic numbers and bytes only; real decoding and face detection run in the
 * native container (checked separately on a real tape, see the package handoff). */
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
let unique = 0;
function candidate(timestamp_ms: number, patch: Partial<AutoCandidate> & { faceScore?: number; faceSharpness?: number; hash?: string } = {}): AutoCandidate {
  const { faceScore = 940, faceSharpness = 800, hash, ...rest } = patch; unique++;
  return { timestamp_ms, sha256: unique.toString(16).padStart(64, '0'), width: 853, height: 480, size_bytes: 40_000,
    quality: { luminance: 120, contrast: 40, sharpness: 30, difference_hash: hash ?? (unique * 0x9e3779b97f4a7c15 % 2 ** 52).toString(16).padStart(16, '0').slice(-16) },
    quality_flags: [], sharpness: { frame: 300, face: faceSharpness }, face: { box: [400, 150, 90, 200], score: faceScore, faces: 1 }, ...rest };
}
const spread = (count: number, durationMs: number, patch: (index: number) => Parameters<typeof candidate>[1] = () => ({})) =>
  Array.from({ length: count }, (_, index) => candidate(Math.floor((index + 0.5) * durationMs / count), patch(index)));

test('a good tape gives 6-12 frames spread over it, in time order', () => {
  const pick = pickAutoFrames(spread(32, 60_000), 60_000);
  assert.ok(pick.chosen.length >= AUTO_FRAMES.minimum && pick.chosen.length <= AUTO_FRAMES.maximum, `chose ${pick.chosen.length}`);
  assert.deepEqual(pick.chosen.map(frame => frame.timestamp_ms), [...pick.chosen.map(frame => frame.timestamp_ms)].sort((a, b) => a - b));
  const gaps = pick.chosen.slice(1).map((frame, index) => frame.timestamp_ms - pick.chosen[index].timestamp_ms);
  assert.ok(Math.min(...gaps) >= Math.floor(60_000 / (AUTO_FRAMES.maximum * 2.5)), 'frames are not bunched together');
  assert.equal(pick.considered, 32); assert.equal(pick.with_face, 32); assert.deepEqual(pick.warnings, []);
});

test('never a frame without a clear face: none, too small, cut by the edge, badly exposed or flat', () => {
  const bad = [
    candidate(1000, { face: null }), candidate(3000, { face: { box: [400, 150, 30, 40], score: 990, faces: 1 } }),
    candidate(5000, { face: { box: [0, 150, 90, 200], score: 990, faces: 1 } }), candidate(7000, { quality_flags: ['EXPOSURE_LIMIT'] }),
    candidate(9000, { quality_flags: ['LOW_DETAIL'] }), candidate(11000, { faceScore: 600 }), candidate(13000, { sharpness: { frame: 300, face: null } }),
  ];
  const pick = pickAutoFrames(bad, 20_000);
  assert.deepEqual(pick.chosen, []); assert.deepEqual(pick.warnings, ['NO_CLEAR_FACE']); assert.equal(pick.with_face, 6);
});

test('blurred frames lose to sharp ones; a turned-away head only fills in when the strict pass is short', () => {
  const tape = spread(30, 30_000, index => index % 2 ? { faceSharpness: 120 } : {});
  const pick = pickAutoFrames(tape, 30_000);
  assert.ok(pick.chosen.every(frame => frame.sharpness.face === 800), 'only the sharp half is chosen');
  const bowed = [...spread(4, 20_000), ...spread(4, 20_000, () => ({ faceScore: 820 })).map(frame => ({ ...frame, timestamp_ms: frame.timestamp_ms + 2_000 }))];
  const relaxed = pickAutoFrames(bowed, 20_000);
  assert.equal(relaxed.chosen.filter(frame => frame.tier === 'strict').length, 4);
  assert.ok(relaxed.chosen.some(frame => frame.tier === 'relaxed' && frame.face!.score === 820), 'lower-confidence faces only fill up to the minimum');
});

test('a short or difficult tape returns fewer frames with a warning, never a lower bar', () => {
  const pick = pickAutoFrames([candidate(500), candidate(2500), candidate(4500)], 5000);
  assert.equal(pick.chosen.length, 3); assert.deepEqual(pick.warnings, ['FEWER_AUTO_FRAMES']);
});

test('near-identical stills (same difference hash) are chosen once', () => {
  const still = spread(20, 40_000, () => ({ hash: 'ffff0000ffff0000' }));
  assert.equal(pickAutoFrames(still, 40_000).chosen.length, 1);
});

test('sharpness: the Laplacian variance falls when the picture is blurred, and can be read inside the face box', () => {
  const width = 64; const height = 64; const sharp = new Uint8Array(width * height); const soft = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { sharp[y * width + x] = (x + y) % 2 ? 230 : 20; soft[y * width + x] = 100 + Math.round(30 * Math.sin(x / 9)); }
  assert.ok(laplacianVariance({ width, height, pixels: sharp }) > 100 * laplacianVariance({ width, height, pixels: soft }));
  const half = new Uint8Array(width * height); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) half[y * width + x] = x < 32 ? sharp[y * width + x] : 128;
  assert.ok(laplacianVariance({ width, height, pixels: half }, [0, 0, 450, 1000]) > laplacianVariance({ width, height, pixels: half }, [550, 0, 450, 1000]));
  const quality = qualityFromRaster({ width, height, pixels: soft }); assert.match(quality.difference_hash, /^[a-f0-9]{16}$/u); assert.ok(quality.luminance > 60 && quality.luminance < 140);
  assert.throws(() => laplacianVariance({ width: 4, height: 4, pixels: new Uint8Array(3) }), /AUTO_RASTER_INVALID/u);
});

test('the candidate pass selects by time and by scene change, as one valid ffmpeg select expression', () => {
  const expression = candidateSelect(60_000);
  assert.match(expression, /^gt\(isnan\(prev_selected_t\)\+gte\(t-prev_selected_t\\,1\.875\)\+gt\(scene\\,0\.3\)\*gte\(t-prev_selected_t\\,0\.938\)\\,0\)$/u);
  assert.match(candidateSelect(2000), /gte\(t-prev_selected_t\\,0\.250\)/u);
});

// --- native result parser -------------------------------------------------------------------------------------------
function jpeg(width: number, height: number, seed: number) {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 3, seed, 1, 2, 3, 4, 5, 6, 7]);
}
const source = new Uint8Array([7, 7, 7, 7]);
function nativeResult(frames = 2) {
  const list = Array.from({ length: frames }, (_, index) => { const bytes = jpeg(853, 480, index);
    return { timestamp_ms: 1000 + index * 3000, width: 853, height: 480, size_bytes: bytes.length, sha256: sha(bytes), bytes: Buffer.from(bytes).toString('base64'), quality_flags: [],
      quality: { luminance: 120, contrast: 40, sharpness: 30, difference_hash: '0123456789abcdef' }, face: { box: [400, 150, 90, 200], score: 940, faces: 1 }, sharpness: { frame: 300, face: 800 }, score: 0.8, tier: 'strict' }; });
  return { ok: true, result: { source_asset_id: 'source1', source_sha256: sha(source), implementation_version: 'frame-auto.v1', detector_version: SUBJECT_DETECTOR.version, model_sha256: SUBJECT_DETECTOR.model_sha256,
    ffmpeg_version: 'ffmpeg version 5.1.9-0+deb12u1 Copyright', considered: 30, with_face: 20, warnings: [], probe: { duration_ms: 22_000 },
    display_geometry: { sample_aspect_ratio: { numerator: 1, denominator: 1 }, display_aspect_ratio: { numerator: 16, denominator: 9 }, width: 853, height: 480 }, frames: list } };
}
test('the native result is checked byte for byte before anything is stored', () => {
  const parsed = parseAutoFramesResult(JSON.stringify(nativeResult()), { source_asset_id: 'source1', bytes: source });
  assert.equal(parsed.frames.length, 2); assert.equal(parsed.considered, 30); assert.equal(parsed.duration_ms, 22_000); assert.equal(sha(parsed.frames[1].bytes), parsed.frames[1].sha256);
  const tamper = (change: (value: ReturnType<typeof nativeResult>) => void) => { const value = nativeResult(); change(value); return JSON.stringify(value); };
  for (const [label, text] of [
    ['bytes do not match their hash', tamper(value => { value.result.frames[0].bytes = Buffer.from(jpeg(853, 480, 9)).toString('base64'); })],
    ['frame is not the display size', tamper(value => { const bytes = jpeg(640, 480, 0); Object.assign(value.result.frames[0], { bytes: Buffer.from(bytes).toString('base64'), sha256: sha(bytes) }); })],
    ['frame after the end of the tape', tamper(value => { value.result.frames[1].timestamp_ms = 22_000; })],
    ['out of time order', tamper(value => { value.result.frames[1].timestamp_ms = 500; })],
    ['more frames than faces', tamper(value => { value.result.with_face = 1; })],
    ['face below the floor', tamper(value => { value.result.frames[0].face.score = 600; })],
    ['another tape', tamper(value => { value.result.source_sha256 = 'f'.repeat(64); })],
    ['unknown key', tamper(value => { Object.assign(value.result, { url: 'https://example.invalid' }); })],
    ['quality flag on a chosen frame', tamper(value => { value.result.frames[0].quality_flags = ['LOW_DETAIL'] as never[]; })],
  ] as const) assert.throws(() => parseAutoFramesResult(text, { source_asset_id: 'source1', bytes: source }), { code: 'VIDEO_PROCESS_FAILED' }, label);
  assert.throws(() => parseAutoFramesResult(JSON.stringify({ ok: false, code: 'VIDEO_DECODE_FAILED' }), { source_asset_id: 'source1', bytes: source }), { code: 'VIDEO_DECODE_FAILED' });
  assert.throws(() => parseAutoFramesResult(JSON.stringify(nativeResult(13)), { source_asset_id: 'source1', bytes: source }), { code: 'VIDEO_PROCESS_FAILED' });
});

// --- stage executor, auto branch -------------------------------------------------------------------------------------
const image = `sha256:${'e'.repeat(64)}`; const configuration = { implementation_version: 'frame-auto.v1', native_image_id: image };
function autoFixture(stage = 'extract_frames') {
  const events: JobEvent[] = []; let writes = 0; const natives: string[] = [];
  const frozen = { candidate_media_id: 'media1', source_asset_id: 'source1', source_sha256: sha(source), source_size_bytes: source.length, source_mime_type: 'video/mp4', source_duration_ms: 22_000, configuration, input_hash: 'a'.repeat(64) };
  const lease: StageLease = { job_id: 'job1', attempt_id: 'attempt1', lease_token: 'synthetic-private-lease', stage, already_completed: false, lease_expires_at: new Date(Date.now() + 90_000).toISOString(), input: frozen };
  const input = { job_id: 'job1', attempt_id: 'attempt1', stage, input_hash: frozen.input_hash, configuration, candidate_media_id: 'media1', timestamps_ms: null, source_duration_ms: 22_000,
    source: { asset_id: 'source1', sha256: sha(source), size_bytes: source.length, mime_type: 'video/mp4' } };
  const found: AutoFramesOut = parseAutoFramesResult(JSON.stringify(nativeResult(3)), { source_asset_id: 'source1', bytes: source });
  const gateway: CandidateStageGateway = { getInput: async () => input, recordEvent: async event => { events.push(structuredClone(event)); return { event_id: event.event_id, applied: true, duplicate: false, stale: false, job_status: event.event_type === 'succeeded' ? 'queued' : 'running' }; } };
  const options: FrameStageOptions = { imageId: image, autoImageId: `sha256:${'a'.repeat(64)}`,
    assets: { read: async () => source, write: async (_scope, output) => { writes++; return { asset_id: `saved${writes}`, sha256: output.sha256, size_bytes: output.bytes.length, mime_type: output.mime_type }; } },
    prepare: async () => { throw new Error('the timestamp path must not run for an auto job'); },
    findAuto: async (_input, supplied) => { natives.push(supplied.imageId); return found; } };
  return { lease, input, gateway, options, events, found, counts: () => ({ writes, natives }) };
}
test('auto job: one native run, every chosen frame stored, real progress, no bytes or lease in the callback', async () => {
  const state = autoFixture(); await executeFrameStage(state.lease, state.gateway, state.options);
  assert.deepEqual(state.counts(), { writes: 3, natives: [`sha256:${'a'.repeat(64)}`] });
  const progress = state.events.filter(event => event.event_type === 'progress').map(event => event.result);
  assert.deepEqual(progress, [{ progress_completed: 0, progress_total: null }, { progress_completed: 1, progress_total: 4 }, { progress_completed: 2, progress_total: 4 }, { progress_completed: 3, progress_total: 4 }, { progress_completed: 4, progress_total: 4 }]);
  const done = state.events.at(-1)!; assert.equal(done.event_type, 'succeeded'); assert.equal(done.result_schema, 'frame-auto-stage.v1');
  assert.deepEqual(Object.keys(done.result!).sort(), ['considered_count', 'display_geometry', 'face_count', 'ffmpeg_version', 'frames', 'implementation_version', 'native_image_id', 'source_asset_id', 'source_sha256', 'warnings']);
  assert.equal(done.result!.native_image_id, image, 'the pinned configuration image is reported, not the local container image');
  assert.deepEqual((done.result!.frames as { asset_id: string; timestamp_ms: number; quality_flags: string[] }[]).map(frame => [frame.asset_id, frame.timestamp_ms, frame.quality_flags.length]), [['saved1', 1000, 0], ['saved2', 4000, 0], ['saved3', 7000, 0]]);
  assert.doesNotMatch(JSON.stringify(state.events.map(event => event.result)), /"bytes"|synthetic-private-lease/u);
  assert.deepEqual(state.events.map(event => event.sequence), state.events.map((_, index) => index + 1));
});
test('auto job: apply stores nothing new; a manual-shaped input or a swapped tape is refused before any work', async () => {
  const apply = autoFixture('apply_frames'); await executeFrameStage(apply.lease, apply.gateway, apply.options);
  assert.deepEqual(apply.counts(), { writes: 0, natives: [] }); assert.deepEqual(apply.events[0].result, { source_asset_id: 'source1' });
  for (const patch of [{ timestamps_ms: [1000] }, { configuration: { ...configuration, implementation_version: 'frame-extraction.v1' } }, { source_duration_ms: 21_000 }]) {
    const state = autoFixture(); state.gateway.getInput = async () => ({ ...state.input, ...patch });
    await assert.rejects(executeFrameStage(state.lease, state.gateway, state.options), { code: 'STAGE_INPUT_INVALID' }); assert.deepEqual(state.counts(), { writes: 0, natives: [] });
  }
  const swapped = autoFixture(); swapped.options.findAuto = async () => ({ ...swapped.found, source_sha256: 'f'.repeat(64) });
  await assert.rejects(executeFrameStage(swapped.lease, swapped.gateway, swapped.options), { code: 'STAGE_INPUT_INVALID' }); assert.equal(swapped.counts().writes, 0);
});
test('auto job: a tape that cannot be decoded fails honestly and stores nothing', async () => {
  const state = autoFixture(); state.options.findAuto = async () => { const { VideoPreparationError } = await import('../../apps/worker/src/video-types.ts'); throw new VideoPreparationError('VIDEO_DECODE_FAILED'); };
  await executeFrameStage(state.lease, state.gateway, state.options);
  const failed = state.events.at(-1)!; assert.equal(failed.event_type, 'failed'); assert.equal(failed.error!.code, 'SOURCE_UNREADABLE'); assert.match(failed.error!.message, /Existing frames were kept/u);
  assert.equal(state.counts().writes, 0);
});
