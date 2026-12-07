// Native portrait_subject task: face geometry for up to 12 frozen JPEGs. Runs only inside the network-less sandbox
// (or the local network-less media container). Input and output are a fixed JSON protocol on stdin/stdout; no path,
// URL, command, filter or model is accepted from the job. The pinned model is verified by size and SHA-256 first.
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

const MAXIMUM_INPUT = 12 * Math.ceil(5 * 1024 * 1024 * 4 / 3) + 64 * 1024;
const HASH = /^[a-f0-9]{64}$/u; const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
function fail(code = 'SUBJECT_INPUT_INVALID') { const error = new Error('Portrait subject detection failed.'); error.code = code; throw error; }
function native(name, args, limit) {
  return new Promise((resolve, reject) => {
    const child = spawn(`/usr/bin/${name}`, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: { LANG: 'C', LC_ALL: 'C' } });
    const chunks = []; let size = 0; let problem = false; const timer = setTimeout(() => { problem = true; child.kill('SIGKILL'); }, 30_000);
    child.on('error', () => { problem = true; }); child.stderr.on('data', () => {});
    child.stdout.on('data', chunk => { size += chunk.length; if (size > limit) { problem = true; child.kill('SIGKILL'); } else chunks.push(chunk); });
    child.on('close', code => { clearTimeout(timer); if (problem || code !== 0) { const error = new Error('Native image tool failed.'); error.code = 'SUBJECT_IMAGE_UNREADABLE'; reject(error); } else resolve(Buffer.concat(chunks)); });
  });
}
let directory; let root;
try {
  const chunks = []; let length = 0; for await (const chunk of process.stdin) { length += chunk.length; if (length > MAXIMUM_INPUT) fail('SUBJECT_LIMIT_EXCEEDED'); chunks.push(chunk); }
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).join(',') !== 'images' || !Array.isArray(input.images) || !input.images.length || input.images.length > 12) fail();
  const images = input.images.map((item, index) => {
    if (!item || typeof item !== 'object' || Object.keys(item).sort().join(',') !== 'asset_id,bytes,height,media_ref,sha256,width' || item.media_ref !== `m${index + 1}`
      || !UUID.test(item.asset_id) || !HASH.test(item.sha256) || !Number.isSafeInteger(item.width) || !Number.isSafeInteger(item.height) || item.width < 1 || item.height < 1
      || item.width > 4096 || item.height > 4096 || typeof item.bytes !== 'string') fail();
    const bytes = Buffer.from(item.bytes, 'base64');
    if (!bytes.length || bytes.length > 5 * 1024 * 1024 || bytes.toString('base64') !== item.bytes || createHash('sha256').update(bytes).digest('hex') !== item.sha256 || bytes[0] !== 0xff || bytes[1] !== 0xd8) fail();
    return { media_ref: item.media_ref, asset_id: item.asset_id, sha256: item.sha256, width: item.width, height: item.height, bytes };
  });
  const model = await readFile(fileURLToPath(new URL(`../models/${SUBJECT_DETECTOR.model}`, import.meta.url)));
  if (model.length !== SUBJECT_DETECTOR.model_bytes || createHash('sha256').update(model).digest('hex') !== SUBJECT_DETECTOR.model_sha256) fail('SUBJECT_MODEL_INVALID');
  // The ONNX runtime is a native addon; if it cannot load or build a session the detector cannot start at all.
  let ort; let session;
  try {
    ort = createRequire(import.meta.url)('onnxruntime-node');
    session = await ort.InferenceSession.create(model, { intraOpNumThreads: 1, interOpNumThreads: 1, executionMode: 'sequential' });
  } catch { fail('SUBJECT_DETECTOR_UNAVAILABLE'); }
  root = await realpath(tmpdir()); directory = await mkdtemp(path.join(root, 'eps-subject-')); let counter = 0;
  const staged = async bytes => { const file = path.join(directory, `image-${counter++}.jpg`); await writeFile(file, bytes, { flag: 'wx', mode: 0o600 }); return file; };
  const media = await detectSubjects(images, {
    async probe(bytes) {
      const text = (await native('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', await staged(bytes)], 1024)).toString('utf8').trim();
      const [width, height] = text.split(',').map(Number); if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) fail('SUBJECT_IMAGE_UNREADABLE');
      return { width, height };
    },
    async raster(bytes, filter) {
      return native('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '1', '-filter_threads', '1', '-i', await staged(bytes), '-vf', filter, '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'],
        SUBJECT_DETECTOR.input * SUBJECT_DETECTOR.input * 3);
    },
    async run(tensor) {
      const outputs = await session.run({ input: new ort.Tensor('float32', tensor, [1, 3, SUBJECT_DETECTOR.input, SUBJECT_DETECTOR.input]) });
      return Object.fromEntries(Object.entries(outputs).map(([name, value]) => [name, { data: value.data, dims: value.dims }]));
    },
  });
  process.stdout.write(JSON.stringify({ ok: true, result: { detector_version: SUBJECT_DETECTOR.version, model_sha256: SUBJECT_DETECTOR.model_sha256, media } }));
} catch (error) {
  // Codes only (never paths, bytes or library diagnostics). portrait-subject.ts throws its codes as the message.
  const named = [error?.code, error?.message].find(value => typeof value === 'string' && /^SUBJECT_[A-Z_]{1,60}$/u.test(value));
  const code = named ?? 'SUBJECT_PROCESS_FAILED';
  process.stdout.write(JSON.stringify({ ok: false, code })); process.exitCode = 1;
} finally {
  if (directory) { const owned = await realpath(directory).catch(() => null); if (owned && path.dirname(owned) === root && path.basename(owned).startsWith('eps-subject-')) await rm(owned, { recursive: true, force: true }); }
}
