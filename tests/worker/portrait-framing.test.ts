import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import type { JobEvent } from '@eps/jobs';
import { appearanceAccessFromGrant } from '../../packages/central/src/appearance-runtime-assets.ts';
import type { AppearanceFilesPort } from '../../apps/worker/src/appearance-stage-executor.ts';
import { executeFramingStage, framingFailure, FRAMING_RETRYABLE_CODES, parseNativeSubjects, type FramingMedia } from '../../apps/worker/src/portrait-framing-stage-executor.ts';
import { NativeSandboxError } from '../../apps/worker/src/native-sandbox.ts';
import { VideoPreparationError } from '../../apps/worker/src/video-types.ts';
import { validateSpecsWorkOrder } from '../../apps/worker/src/n8n-orchestrator.ts';
import { SUBJECT_DETECTOR, bgrToTensor, chooseSubject, decodeYuNet, detectSubjects, jpegOrientation, orientationFilter, suppress, LETTERBOX_FILTER, type HeadOutputs } from '../../apps/worker/src/portrait-subject.ts';
import { autoFraming } from '../../packages/templates/versions/1.4.3/framing.ts';

// Synthetic tensors, bytes and an in-memory gateway: no network, storage, database or provider. The real-detector test
// at the end runs only against a local private folder (EPS_PORTRAIT_FIXTURE_DIR) and is skipped otherwise.

/** YuNet heads with one confident cell per entry: [stride, row, col, dx, dy, logW, logH]. */
function heads(cells: [number, number, number, number, number, number, number][], score = 0.9): HeadOutputs {
  const out: HeadOutputs = {};
  for (const stride of SUBJECT_DETECTOR.strides) {
    const n = (640 / stride) ** 2;
    out[`cls_${stride}`] = { data: new Float32Array(n), dims: [1, n, 1] }; out[`obj_${stride}`] = { data: new Float32Array(n), dims: [1, n, 1] };
    out[`bbox_${stride}`] = { data: new Float32Array(n * 4), dims: [1, n, 4] }; out[`kps_${stride}`] = { data: new Float32Array(n * 10), dims: [1, n, 10] };
  }
  for (const [stride, row, col, dx, dy, lw, lh] of cells) {
    const i = row * (640 / stride) + col;
    (out[`cls_${stride}`].data as Float32Array)[i] = score; (out[`obj_${stride}`].data as Float32Array)[i] = score;
    (out[`bbox_${stride}`].data as Float32Array).set([dx, dy, lw, lh], i * 4);
    // Eyes a little above the box centre, left and right.
    (out[`kps_${stride}`].data as Float32Array).set([dx - 0.3, dy - 0.2, dx + 0.3, dy - 0.2, dx, dy, dx - 0.2, dy + 0.3, dx + 0.2, dy + 0.3], i * 10);
  }
  return out;
}

test('YuNet heads decode to boxes and eye points as FaceDetectorYN does; NMS keeps the best of overlapping boxes', () => {
  const faces = decodeYuNet(heads([[32, 4, 10, 0.5, 0.5, Math.log(3), Math.log(4)]]));
  assert.equal(faces.length, 1); const [face] = faces;
  assert.deepEqual([face.x, face.y, face.w, face.h].map(v => Math.round(v)), [(10.5 * 32) - 48, (4.5 * 32) - 64, 96, 128].map(Math.round));
  assert.deepEqual(face.eyes.map(p => p.map(v => Math.round(v))), [[326, 138], [346, 138]]);
  assert.equal(decodeYuNet(heads([[32, 4, 10, 0.5, 0.5, 1, 1]], 0.5)).length, 0, 'below the 0.6 score threshold');
  const overlapping = decodeYuNet(heads([[32, 4, 10, 0.5, 0.5, Math.log(3), Math.log(4)], [16, 9, 21, 0.5, 0.5, Math.log(6), Math.log(8)]]));
  assert.equal(overlapping.length, 2); assert.equal(suppress(overlapping).length, 1);
  assert.throws(() => decodeYuNet({}), /SUBJECT_MODEL_OUTPUT_INVALID/u);
});

test('the chosen subject is the largest face, in thousandths of the original picture; padding and extra people are handled', () => {
  // 800x480 frame letterboxed into 640x384 (scale 0.8): a box at (300,80,60,90) in letterbox space.
  const big = { x: 300, y: 80, w: 60, h: 90, score: 0.9, eyes: [[320, 110], [340, 110]] as [[number, number], [number, number]] };
  const small = { x: 40, y: 40, w: 20, h: 30, score: 0.95, eyes: [[45, 50], [55, 50]] as [[number, number], [number, number]] };
  const padding = { x: 300, y: 500, w: 60, h: 90, score: 0.99, eyes: [[320, 520], [340, 520]] as [[number, number], [number, number]] };
  const subject = chooseSubject([small, big, padding], 800, 480);
  assert.equal(subject.status, 'found');
  assert.deepEqual(subject.face, [469, 208, 94, 234]); assert.deepEqual(subject.eyes, [[500, 286], [531, 286]]);
  assert.equal(subject.faces, 1, 'the small face is under a quarter of the chosen one');
  assert.equal(chooseSubject([big, { ...big, x: 100 }], 800, 480).faces, 2);
  assert.deepEqual(chooseSubject([], 800, 480), { status: 'none', face: null, eyes: null, score: null, faces: 0 });
});

test('EXIF orientation is read from the JPEG and mapped to an upright filter', () => {
  // SOI, APP1 Exif (big-endian TIFF) with one IFD0 entry: Orientation (0x0112) SHORT = 6, then SOS.
  const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0]);
  const app1 = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), Buffer.from([(app1.length + 2) >> 8, (app1.length + 2) & 0xff]), app1, Buffer.from([0xff, 0xda, 0, 2])]);
  assert.equal(jpegOrientation(jpeg), 6); assert.deepEqual(orientationFilter(6), { filter: 'transpose=1,', swaps: true });
  assert.equal(jpegOrientation(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2])), 1); assert.equal(jpegOrientation(Buffer.from('not a jpeg')), 1);
  assert.deepEqual(orientationFilter(1), { filter: '', swaps: false }); assert.equal(orientationFilter(3).swaps, false);
});

test('a picture whose upright size differs from its frozen size is reported as no face, never guessed', async () => {
  const runs: string[] = [];
  const out = await detectSubjects([{ media_ref: 'm1', asset_id: '7b000000-0000-4000-8000-000000000001', sha256: 'a'.repeat(64), width: 800, height: 1000, bytes: Buffer.from([0xff, 0xd8, 0xff, 0xda]) }], {
    async probe() { return { width: 1000, height: 1000 }; }, async raster(_bytes, filter) { runs.push(filter); return new Uint8Array(640 * 640 * 3); }, async run() { return heads([]); } });
  assert.deepEqual(out, [{ media_ref: 'm1', asset_id: '7b000000-0000-4000-8000-000000000001', status: 'none', face: null, eyes: null, score: null, faces: 0 }]); assert.deepEqual(runs, []);
});

// ---- Stage executor ----------------------------------------------------------------------------------------------
const job = '7b000000-0000-4000-8000-000000000001', attempt = '7b000000-0000-4000-8000-000000000002', workspace = '7b000000-0000-4000-8000-000000000003';
const photo = '7b000000-0000-4000-8000-000000000011', frame = '7b000000-0000-4000-8000-000000000012';
const bytes: Record<string, Uint8Array> = { [photo]: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 1]), [frame]: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 2, 2]) };
const sha = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');
const inputHash = 'c'.repeat(64); const imageId = 'sha256:' + '9'.repeat(64);
const media = [
  { media_ref: 'm1', asset_id: photo, source_kind: 'photo', mime_type: 'image/jpeg', size_bytes: 6, sha256: sha(bytes[photo]), width: 800, height: 1000 },
  { media_ref: 'm2', asset_id: frame, source_kind: 'frame', mime_type: 'image/jpeg', size_bytes: 6, sha256: sha(bytes[frame]), width: 800, height: 480 }];
const stageInput = (image = imageId) => ({ schema_version: '1.0', workspace_id: workspace, configuration: { detector_version: 'portrait-subject.v1', native_image_id: image }, media,
  job_id: job, attempt_id: attempt, stage: 'detect_subjects', input_hash: inputHash });
const lease = () => ({ job_id: job, stage: 'detect_subjects', attempt_id: attempt, lease_token: 'd'.repeat(64), lease_expires_at: new Date(Date.now() + 60_000).toISOString(), already_completed: false, input: { input_hash: inputHash } });
const found = (ref: string, asset: string) => ({ media_ref: ref, asset_id: asset, status: 'found', face: [416, 112, 90, 195], eyes: [[437, 183], [475, 182]], score: 940, faces: 1 });
function harness(options: { image?: string; tamper?: boolean; native?: unknown } = {}) {
  const events: JobEvent[] = []; const fetched: string[] = []; const detected: unknown[] = [];
  const gateway = { async getInput() { return stageInput(options.image); },
    async recordEvent(event: JobEvent) { events.push(event); return { event_id: event.event_id, applied: true, duplicate: false, stale: false, job_status: event.event_type === 'succeeded' ? 'succeeded' as const : event.event_type === 'failed' ? 'failed' as const : 'running' as const }; } };
  const files: AppearanceFilesPort = { async getAssetAccess(input) {
    const item = media.find(entry => entry.asset_id === input.asset_id)!;
    return appearanceAccessFromGrant({ asset_id: item.asset_id, bucket: item.source_kind === 'photo' ? 'eps-candidate-photos' : 'eps-candidate-outputs',
      object_key: item.source_kind === 'photo' ? `archive/${item.asset_id}.jpg` : `jobs/${job}/attempts/${attempt}/${item.asset_id}.jpg`, permission: 'read', grant_token: 'g'.repeat(43),
      expires_at: new Date(Date.now() + 30_000).toISOString(), mime_type: 'image/jpeg', size_bytes: 6, sha256: item.sha256 }, input, 'sb_publishable_synthetic'); } };
  const fetcher = (async (url: string) => { fetched.push(url); const id = url.match(/([a-f0-9-]{36})\.jpg$/u)![1];
    return new Response(new Uint8Array(options.tamper && id === frame ? Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]) : bytes[id]), { headers: { 'Content-Type': 'image/jpeg' } }); }) as typeof fetch;
  const detect = async (images: unknown[], scope: { imageId: string }) => { detected.push({ images, imageId: scope.imageId });
    return options.native ?? { ok: true, result: { detector_version: 'portrait-subject.v1', model_sha256: SUBJECT_DETECTOR.model_sha256, media: [found('m1', photo), { media_ref: 'm2', asset_id: frame, status: 'none', face: null, eyes: null, score: null, faces: 0 }] } }; };
  return { events, fetched, detected, run: () => executeFramingStage(lease(), gateway, { files, imageId, fetch: fetcher, detect, heartbeatMs: 10_000 }) };
}

test('reads the frozen pictures through scoped grants, detects natively and posts the validated geometry once', async () => {
  const h = harness(); const outcome = await h.run();
  assert.equal(outcome.already_completed, false); assert.equal(h.fetched.length, 2); assert.equal(h.detected.length, 1);
  assert.deepEqual(h.events.map(event => event.event_type), ['succeeded']);
  const [event] = h.events; assert.equal(event.stage, 'detect_subjects'); assert.equal(event.result_schema, 'portrait-framing-result.v1');
  assert.deepEqual(event.result, { schema_version: '1.0', detector_version: 'portrait-subject.v1', model_sha256: SUBJECT_DETECTOR.model_sha256,
    media: [found('m1', photo), { media_ref: 'm2', asset_id: frame, status: 'none', face: null, eyes: null, score: null, faces: 0 }] });
  const sent = h.detected[0] as { images: { width: number; height: number; bytes: Uint8Array }[]; imageId: string };
  assert.equal(sent.imageId, imageId); assert.deepEqual(sent.images.map(image => [image.width, image.height]), [[800, 1000], [800, 480]]);
});

test('a worker on another detector image refuses to answer; bad bytes and bad native results fail honestly', async () => {
  const other = harness({ image: 'sha256:' + '8'.repeat(64) }); await other.run();
  assert.equal(other.detected.length, 0); assert.equal(other.events[0].event_type, 'failed');
  assert.deepEqual(other.events[0].error && { code: other.events[0].error.code, retryable: other.events[0].error.retryable, reason_code: other.events[0].error.details.reason_code },
    { code: 'DETECTOR_IMAGE_MISMATCH', retryable: false, reason_code: 'NATIVE_IMAGE_MISMATCH' });
  assert.match(String(other.events[0].error?.details.reason), /different face-detector release/u);
  const tampered = harness({ tamper: true }); await tampered.run();
  assert.equal(tampered.detected.length, 0); assert.deepEqual(tampered.events[0].error && { code: tampered.events[0].error.code, retryable: tampered.events[0].error.retryable }, { code: 'DEPENDENCY_UNAVAILABLE', retryable: true });
  const unreadable = harness({ native: { ok: false, code: 'SUBJECT_IMAGE_UNREADABLE' } }); await unreadable.run();
  assert.equal(unreadable.events[0].error?.code, 'SOURCE_UNREADABLE'); assert.equal(unreadable.events[0].error?.retryable, false);
  const wrong = harness({ native: { ok: true, result: { detector_version: 'portrait-subject.v1', model_sha256: SUBJECT_DETECTOR.model_sha256, media: [found('m2', frame), found('m1', photo)] } } }); await wrong.run();
  assert.equal(wrong.events[0].error?.code, 'RESULT_INVALID', 'results must follow the frozen order');
});

test('every native, sandbox and detector failure has its own job code, a readable reason and an honest retry flag', async () => {
  const cases: [unknown, string, boolean][] = [
    [new NativeSandboxError('NATIVE_BUSY'), 'DETECTOR_BUSY', true],
    [new NativeSandboxError('NATIVE_TIMEOUT'), 'DETECTOR_TIMEOUT', true],
    [new NativeSandboxError('NATIVE_EXECUTION_UNCONFIRMED'), 'DETECTOR_RUN_FAILED', false],
    [new NativeSandboxError('NATIVE_ISOLATION_UNAVAILABLE'), 'DETECTOR_ISOLATION_FAILED', false],
    [new NativeSandboxError('NATIVE_OUTPUT_INVALID'), 'DETECTOR_OUTPUT_INVALID', false],
    [new NativeSandboxError('NATIVE_CONFIGURATION_INVALID'), 'DETECTOR_CONFIGURATION_INVALID', false],
    [new NativeSandboxError('NATIVE_CLEANUP_UNCONFIRMED'), 'DETECTOR_CLEANUP_UNCONFIRMED', false],
    [new NativeSandboxError('NATIVE_INPUT_INVALID'), 'DETECTOR_INPUT_INVALID', false],
    [new VideoPreparationError('VIDEO_PREPARATION_BUSY', 'busy', true), 'DETECTOR_BUSY', true],
    [new VideoPreparationError('VIDEO_PROCESS_TIMEOUT'), 'DETECTOR_TIMEOUT', true],
    [new VideoPreparationError('VIDEO_CONTAINER_UNAVAILABLE'), 'DEPENDENCY_UNAVAILABLE', true],
    [new VideoPreparationError('VIDEO_CONTAINER_CONFIGURATION_INVALID'), 'DETECTOR_IMAGE_MISMATCH', false],
    [new Error('private provider diagnostic /tmp/x'), 'PROCESSING_FAILED', false],
  ];
  for (const [error, code, retryable] of cases) {
    const out = framingFailure(error);
    assert.equal(out.code, code, String((error as Error).message)); assert.equal(out.retryable, retryable, code);
    assert.equal(typeof out.details.reason, 'string'); assert.ok(String(out.details.reason).length > 20, code);
    assert.match(String(out.details.reason_code), /^[A-Z][A-Z0-9_]{1,63}$/u); assert.ok(out.message.endsWith('Existing framing was kept.'));
    assert.ok(!JSON.stringify(out).includes('/tmp/x'), 'no diagnostics leak');
  }
  assert.equal(framingFailure(new NativeSandboxError('NATIVE_BUSY')).details.reason_code, 'NATIVE_BUSY');
  // Codes the detector process reports inside the sandbox reach the job.
  for (const [native, code, retryable] of [['SUBJECT_IMAGE_UNREADABLE', 'SOURCE_UNREADABLE', false], ['SUBJECT_MODEL_INVALID', 'DETECTOR_MODEL_INVALID', false],
    ['SUBJECT_DETECTOR_UNAVAILABLE', 'DETECTOR_UNAVAILABLE', false], ['SUBJECT_LIMIT_EXCEEDED', 'DETECTOR_INPUT_INVALID', false], ['SUBJECT_IMAGE_SIZE_INVALID', 'SOURCE_UNREADABLE', false],
    ['SUBJECT_PROCESS_FAILED', 'DETECTOR_RUN_FAILED', false]] as const) {
    const h = harness({ native: { ok: false, code: native } }); await h.run();
    assert.deepEqual(h.events[0].error && { code: h.events[0].error.code, retryable: h.events[0].error.retryable, reason_code: h.events[0].error.details.reason_code }, { code, retryable, reason_code: native });
  }
  // A thrown sandbox error during detection is published as a failed event, not swallowed.
  const busy = harness(); const run = executeFramingStage(lease(), { async getInput() { return stageInput(); }, async recordEvent(event: JobEvent) { busy.events.push(event); return { event_id: event.event_id, applied: true, duplicate: false, stale: false, job_status: 'queued' as const }; } },
    { files: { async getAssetAccess(input) { return appearanceAccessFromGrant({ asset_id: input.asset_id, bucket: 'eps-candidate-photos', object_key: `archive/${input.asset_id}.jpg`, permission: 'read', grant_token: 'g'.repeat(43), expires_at: new Date(Date.now() + 30_000).toISOString(), mime_type: 'image/jpeg', size_bytes: 6, sha256: sha(bytes[input.asset_id]) }, input, 'sb_publishable_synthetic'); } },
      imageId, fetch: (async (url: string) => new Response(new Uint8Array(bytes[url.match(/([a-f0-9-]{36})\.jpg$/u)![1]]), { headers: { 'Content-Type': 'image/jpeg' } })) as typeof fetch,
      detect: async () => { throw new NativeSandboxError('NATIVE_BUSY'); }, heartbeatMs: 10_000 });
  await run; assert.deepEqual(busy.events.map(event => [event.event_type, event.error?.code, event.error?.retryable]), [['failed', 'DETECTOR_BUSY', true]]);
});

test('m63 retries exactly the temporary codes the worker marks retryable, admits every worker code and pins the bodies it replaces', async () => {
  const sql = await readFile(new URL('../../supabase/migrations/20261207100000_m63_framing_errors.sql', import.meta.url), 'utf8');
  assert.ok(sql.includes("'d4750d71821216a5d3faaf8d996a14ef'") && sql.includes("'da69aefea4d8360d71079a1da15b7280'"), 'md5 pins of the live m29 bodies');
  const retry = sql.match(/failed_code in\(([^)]*)\)\);/u)![1].match(/'([A-Z_]+)'/gu)!.map(value => value.slice(1, -1)).sort();
  assert.deepEqual(retry, [...FRAMING_RETRYABLE_CODES].sort());
  const admitted = new Set(sql.match(/failed_code:=case when p_event#>>'\{error,code\}' in\(([^)]*)\)/u)![1].match(/'([A-Z_]+)'/gu)!.map(value => value.slice(1, -1)));
  const all = ['DEPENDENCY_UNAVAILABLE', 'DETECTOR_BUSY', 'DETECTOR_TIMEOUT', 'DETECTOR_IMAGE_MISMATCH', 'DETECTOR_MODEL_INVALID', 'DETECTOR_UNAVAILABLE', 'DETECTOR_ISOLATION_FAILED',
    'DETECTOR_OUTPUT_INVALID', 'DETECTOR_CONFIGURATION_INVALID', 'DETECTOR_CLEANUP_UNCONFIRMED', 'DETECTOR_INPUT_INVALID', 'DETECTOR_RUN_FAILED', 'SOURCE_UNREADABLE', 'RESULT_INVALID'];
  for (const code of all) { assert.ok(admitted.has(code), code); assert.ok(sql.includes(`when '${code}' then '`), `server reason for ${code}`); }
  assert.ok(sql.includes('create trigger framing_follow_native_pin after update of native_image_id on eps.frame_extraction_config'), 'the portrait pin follows the frame pin');
  assert.ok(sql.includes("if current_user<>'postgres'then raise exception'M63_TARGET_REQUIRED'"));
});

test('native results are checked shape by shape against the frozen media', () => {
  const frozen: FramingMedia[] = [{ media_ref: 'm1', asset_id: photo, size_bytes: 6, sha256: 'a'.repeat(64), width: 800, height: 1000 }];
  const ok = (entry: unknown) => ({ ok: true, result: { detector_version: 'portrait-subject.v1', model_sha256: SUBJECT_DETECTOR.model_sha256, media: [entry] } });
  assert.equal(parseNativeSubjects(ok(found('m1', photo)), frozen).length, 1);
  for (const bad of [{ ...found('m1', photo), face: [1, 2, 3] }, { ...found('m1', photo), face: [0, 0, 0, 10] }, { ...found('m1', photo), eyes: [[1, 2]] }, { ...found('m1', photo), score: 2000 },
    { ...found('m1', photo), extra: true }, { media_ref: 'm1', asset_id: photo, status: 'none', face: [1, 1, 1, 1], eyes: null, score: null, faces: 0 }])
    assert.throws(() => parseNativeSubjects(ok(bad), frozen), /detector result was rejected/u, JSON.stringify(bad));
  assert.throws(() => parseNativeSubjects({ ok: true, result: { detector_version: 'portrait-subject.v1', model_sha256: 'f'.repeat(64), media: [found('m1', photo)] } }, frozen));
});

test('the candidate route accepts a portrait_framing work order for detect_subjects only', () => {
  const envelope = { event_id: '7b000000-0000-4000-8000-000000000041', event_type: 'job.stage_ready', contract_version: '1.0', job_id: job, kind: 'portrait_framing', stage: 'detect_subjects', input_hash: inputHash, correlation_id: job } as const;
  const order = validateSpecsWorkOrder({ schema_version: '1.0', event_id: envelope.event_id, job_id: job, kind: 'portrait_framing', stage: 'detect_subjects', input_hash: inputHash,
    correlation_id: job, workflow_execution_id: 'n8n-1', handler: 'native.detect_subjects' }, envelope as never);
  assert.equal(order.handler, 'native.detect_subjects');
});

// ---- Real detector on private local pictures (never committed) ---------------------------------------------------
const fixtures = process.env.EPS_PORTRAIT_FIXTURE_DIR;
test('the pinned model finds a face in every private sample and frames it to the house standard', { skip: !fixtures && 'set EPS_PORTRAIT_FIXTURE_DIR to a folder of local portrait JPEG/PNG files' }, async () => {
  const model = await readFile(new URL('../../apps/worker/models/face_detection_yunet_2023mar.onnx', import.meta.url));
  assert.equal(createHash('sha256').update(model).digest('hex'), SUBJECT_DETECTOR.model_sha256);
  const ort = createRequire(new URL('../../apps/worker/package.json', import.meta.url))('onnxruntime-node');
  const session = await ort.InferenceSession.create(model, { intraOpNumThreads: 1, interOpNumThreads: 1 });
  const names = (await readdir(fixtures!)).filter(name => /\.(?:jpe?g|png)$/iu.test(name)).sort(); assert(names.length > 0);
  for (const name of names) {
    const file = path.join(fixtures!, name);
    const [width, height] = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout.trim().split(',').map(Number);
    const [result] = await detectSubjects([{ media_ref: 'm1', asset_id: photo, sha256: 'a'.repeat(64), width, height, bytes: await readFile(file) }], {
      async probe() { return { width, height }; },
      async raster(_bytes, filter) { return spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', filter, '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 2 * 640 * 640 * 3 }).stdout; },
      async run(tensor) { const out = await session.run({ input: new ort.Tensor('float32', tensor, [1, 3, 640, 640]) }); return Object.fromEntries(Object.entries(out).map(([key, value]) => [key, value as never])); } });
    assert.equal(result.status, 'found', name);
    const framing = autoFraming([width, height], 464 / 499, 499, { face: result.face as never, eyes: result.eyes as never });
    assert(framing.zoom >= 1 && framing.zoom <= 4, name);
  }
  assert.equal(LETTERBOX_FILTER.includes('pad=640:640'), true); assert.equal(bgrToTensor(new Uint8Array(640 * 640 * 3)).length, 640 * 640 * 3);
});

test('m29 registers exactly the pinned 1.4.3 template and accepts exactly the pinned detector and prompt', async () => {
  const sql = await readFile(new URL('../../supabase/migrations/20261128120000_m29_portrait_framing.sql', import.meta.url), 'utf8');
  const registry = JSON.parse(await readFile(new URL('../../packages/templates/versions/1.4.3/registry.json', import.meta.url), 'utf8'));
  assert.ok(sql.includes(`'1.4.3','${registry.content_sha256}'`), 'migration and template registry agree');
  assert.ok(sql.includes(`detector_version='${SUBJECT_DETECTOR.version}'`));
  const { FRAME_SELECTION_PROMPT, FRAME_SELECTION_PROMPT_VERSION } = await import('../../packages/integrations/src/prompts/frame-selection-v2.ts');
  assert.ok(sql.includes(`'${FRAME_SELECTION_PROMPT_VERSION}' and metadata->>'prompt_sha256'='${createHash('sha256').update(FRAME_SELECTION_PROMPT).digest('hex')}'`));
});
