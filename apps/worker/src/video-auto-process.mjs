// Native video_auto task (package J): finds 6-12 good real frames in one tape. Runs only inside the network-less
// sandbox (or the local network-less media container). Fixed JSON protocol on stdin/stdout; no path, URL, command,
// filter or model is accepted from the job. The pinned face model is verified by size and SHA-256 before use.
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, URL } from 'node:url';
import { SUBJECT_DETECTOR, detectSubjects } from './portrait-subject.ts';
import { findAutoFramesNative } from './video-auto-native.ts';
import { VIDEO_LIMITS, VideoPreparationError } from './video-types.ts';

function image(name, args, limit) {
  return new Promise((resolve, reject) => {
    const child = spawn(`/usr/bin/${name}`, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: { LANG: 'C', LC_ALL: 'C' } });
    const chunks = []; let size = 0; let problem = false; const timer = setTimeout(() => { problem = true; child.kill('SIGKILL'); }, 30_000);
    child.on('error', () => { problem = true; }); child.stderr.on('data', () => {});
    child.stdout.on('data', chunk => { size += chunk.length; if (size > limit) { problem = true; child.kill('SIGKILL'); } else chunks.push(chunk); });
    child.on('close', code => { clearTimeout(timer); if (problem || code !== 0) reject(new VideoPreparationError('VIDEO_FACE_IMAGE_UNREADABLE')); else resolve(Buffer.concat(chunks)); });
  });
}
let directory; let root;
try {
  let length = 0; const chunks = [];
  for await (const chunk of process.stdin) { length += chunk.length; if (length > Math.ceil(VIDEO_LIMITS.maximumBytes * 4 / 3) + 4096) throw new VideoPreparationError('VIDEO_LIMIT_EXCEEDED'); chunks.push(chunk); }
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).sort().join(',') !== 'bytes,mime_type,source_asset_id' || typeof input.bytes !== 'string') throw new VideoPreparationError('VIDEO_SOURCE_INVALID');
  const bytes = Buffer.from(input.bytes, 'base64'); if (bytes.toString('base64') !== input.bytes) throw new VideoPreparationError('VIDEO_SOURCE_INVALID');
  const model = await readFile(fileURLToPath(new URL(`../models/${SUBJECT_DETECTOR.model}`, import.meta.url)));
  if (model.length !== SUBJECT_DETECTOR.model_bytes || createHash('sha256').update(model).digest('hex') !== SUBJECT_DETECTOR.model_sha256) throw new VideoPreparationError('VIDEO_FACE_MODEL_INVALID');
  let ort; let session;
  try {
    ort = createRequire(import.meta.url)('onnxruntime-node');
    session = await ort.InferenceSession.create(model, { intraOpNumThreads: 1, interOpNumThreads: 1, executionMode: 'sequential' });
  } catch { throw new VideoPreparationError('VIDEO_FACE_DETECTOR_UNAVAILABLE'); }
  root = await realpath(tmpdir()); directory = await mkdtemp(path.join(root, 'eps-autoface-')); let counter = 0;
  const staged = async data => { const file = path.join(directory, `image-${counter++}.jpg`); await writeFile(file, data, { flag: 'wx', mode: 0o600 }); return file; };
  const runtime = {
    async probe(data) {
      const text = (await image('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', await staged(data)], 1024)).toString('utf8').trim();
      const [width, height] = text.split(',').map(Number); if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) throw new VideoPreparationError('VIDEO_FACE_IMAGE_UNREADABLE');
      return { width, height };
    },
    async raster(data, filter) {
      return image('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '1', '-filter_threads', '1', '-i', await staged(data), '-vf', filter, '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'],
        SUBJECT_DETECTOR.input * SUBJECT_DETECTOR.input * 3);
    },
    async run(tensor) {
      const outputs = await session.run({ input: new ort.Tensor('float32', tensor, [1, 3, SUBJECT_DETECTOR.input, SUBJECT_DETECTOR.input]) });
      return Object.fromEntries(Object.entries(outputs).map(([name, value]) => [name, { data: value.data, dims: value.dims }]));
    },
  };
  const result = await findAutoFramesNative({ source_asset_id: input.source_asset_id, mime_type: input.mime_type, bytes }, images => detectSubjects(images, runtime));
  process.stdout.write(JSON.stringify({ ok: true, result: { ...result, detector_version: SUBJECT_DETECTOR.version, model_sha256: SUBJECT_DETECTOR.model_sha256,
    frames: result.frames.map(frame => ({ ...frame, bytes: Buffer.from(frame.bytes).toString('base64') })) } }));
} catch (error) {
  // Codes only (never paths, bytes or library diagnostics).
  process.stdout.write(JSON.stringify({ ok: false, code: error instanceof VideoPreparationError ? error.code : 'VIDEO_PROCESS_FAILED' })); process.exitCode = 1;
} finally {
  if (directory) { const owned = await realpath(directory).catch(() => null); if (owned && path.dirname(owned) === root && path.basename(owned).startsWith('eps-autoface-')) await rm(owned, { recursive: true, force: true }); }
}
