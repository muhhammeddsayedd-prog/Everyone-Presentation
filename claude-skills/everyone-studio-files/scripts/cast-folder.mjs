#!/usr/bin/env node
// Everyone Studio · cast-folder: hands a local cast folder to "Bring in cast" and sends the files Claude chose.
//
//   node cast-folder.mjs scan   "<folder>" --server <origin> --ticket <ticket>   lists the folder and hands the listing over
//   node cast-folder.mjs upload "<folder>" --server <origin> --ticket <ticket>   sends the tapes and photos Claude reserved
//   node cast-folder.mjs scan   "<folder>" --out listing.json                     lists the folder only (nothing is sent)
//
// The ticket comes from Claude (bring_in_cast {step: "ticket"}); it can be given as EPS_INTAKE_TICKET instead of --ticket.
// It acts as nobody: it can only hand over this listing and read the upload targets Claude reserved. Everything that
// changes the library (checking, creating people, adding them to a project, finishing uploads) Claude does in the
// person's own session. No dependencies; ffprobe/ffmpeg (if installed) give tape lengths, photo fingerprints and JPEGs.
/* global Buffer, process, console, fetch, URL, AbortSignal, setTimeout, clearTimeout */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const TOOL = 'cast-folder/1';
const MIB = 1024 * 1024;
// The same rules as the app (packages/domain/src/cast-intake.ts and apps/web/lib/cast-intake/*).
export const TAPE_EXTENSIONS = ['mp4', 'mov', 'webm', 'mkv', 'm4v'];
export const PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'];
export const FULL_HASH_LIMIT = 64 * MIB;
export const TAPE_MAX_BYTES = 256 * MIB;
export const PHOTO_MAX_BYTES = 40 * MIB;
export const MAX_FILES = 5000;
const ORIGINAL = { side: 4096, bytes: 5 * MIB };
const THUMB = { side: 512, bytes: 1 * MIB };
const TUS_CHUNK = 6 * MIB;

// ---------------------------------------------------------------------------------------------------------------
// The folder
// ---------------------------------------------------------------------------------------------------------------

/** Files that are never cast material (system files, macOS resource forks). */
export function ignoredPath(relative) {
  const parts = relative.split('/');
  const name = parts.at(-1) ?? '';
  return parts.some(part => part === '__MACOSX' || part === '.git') || name.startsWith('.') || /^(thumbs\.db|desktop\.ini)$/iu.test(name);
}

export function fileKind(name) {
  const ext = name.includes('.') ? name.split('.').at(-1).toLowerCase() : '';
  if (TAPE_EXTENSIONS.includes(ext)) return 'tape';
  if (PHOTO_EXTENSIONS.includes(ext)) return 'photo';
  return 'other';
}

/** Every file under root (links are not followed). Paths start with the folder's own name, as a browser gives them. */
export async function walkFolder(root) {
  const out = [];
  async function walk(dir, prefix) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (ignoredPath(relative)) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(abs, relative);
      else if (entry.isFile()) { const info = await stat(abs); out.push({ path: relative, abs, size: info.size, mtimeMs: Math.floor(info.mtimeMs) }); }
    }
  }
  await walk(root, path.basename(path.resolve(root)));
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// ---------------------------------------------------------------------------------------------------------------
// Fingerprints
// ---------------------------------------------------------------------------------------------------------------

export function sha256Hex(bytes) { return createHash('sha256').update(bytes).digest('hex'); }

export function sha256File(abs) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(abs).on('data', chunk => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
  });
}

/** sha256 of size (8-byte big-endian) || first 1 MiB || last 1 MiB: the c18 quick fingerprint, as the app makes it. */
export async function quickFingerprint(abs, size) {
  const handle = await open(abs, 'r');
  try {
    const head = Buffer.alloc(Math.min(MIB, size)); await handle.read(head, 0, head.length, 0);
    const tailStart = Math.max(0, size - MIB); const tail = Buffer.alloc(size - tailStart); await handle.read(tail, 0, tail.length, tailStart);
    const length = Buffer.alloc(8); length.writeBigUInt64BE(BigInt(size));
    return sha256Hex(Buffer.concat([length, head, tail]));
  } finally { await handle.close(); }
}

/** Perceptual hash (64-bit dHash, hex) of 72 grey values drawn at 9×8: left darker than right = 1, first bit highest. */
export function dHash(grey) {
  if (grey.length !== 72) throw new Error('dHash needs 9×8 = 72 grey values.');
  let bits = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (grey[y * 9 + x] < grey[y * 9 + x + 1] ? 1n : 0n);
  return bits.toString(16).padStart(16, '0');
}

/** EXIF orientation (1–8) of a JPEG from its first bytes; 1 when there is none. */
export function exifOrientation(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 4 < bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1]; const length = view.getUint16(i + 2);
    if (marker === 0xe1 && bytes[i + 4] === 0x45 && bytes[i + 5] === 0x78 && bytes[i + 6] === 0x69 && bytes[i + 7] === 0x66) {
      const tiff = i + 10; if (tiff + 8 > bytes.length) return 1;
      const little = bytes[tiff] === 0x49;
      const u16 = at => view.getUint16(at, little); const u32 = at => view.getUint32(at, little);
      const ifd = tiff + u32(tiff + 4); if (ifd + 2 > bytes.length) return 1;
      const count = u16(ifd);
      for (let n = 0; n < count; n++) {
        const entry = ifd + 2 + n * 12; if (entry + 12 > bytes.length) return 1;
        if (u16(entry) === 0x0112) { const value = u16(entry + 8); return value >= 1 && value <= 8 ? value : 1; }
      }
      return 1;
    }
    if (marker === 0xda || length < 2) return 1;
    i += 2 + length;
  }
  return 1;
}

/** ffmpeg filters that turn a picture the way its EXIF orientation says (ffmpeg is told not to do it on its own). */
export function orientationFilters(orientation) {
  return ({ 2: ['hflip'], 3: ['hflip', 'vflip'], 4: ['vflip'], 5: ['transpose=0'], 6: ['transpose=1'], 7: ['transpose=3'], 8: ['transpose=2'] })[orientation] ?? [];
}

// ---------------------------------------------------------------------------------------------------------------
// ffprobe / ffmpeg
// ---------------------------------------------------------------------------------------------------------------

function run(command, args, timeoutMs = 120_000) {
  return new Promise(resolve => {
    let child;
    try { child = spawn(command, args, { windowsHide: true }); } catch { resolve({ code: -1, stdout: Buffer.alloc(0), stderr: '' }); return; }
    const out = []; let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', chunk => out.push(chunk));
    child.stderr.on('data', chunk => { if (err.length < 4000) err += chunk; });
    child.on('error', () => { clearTimeout(timer); resolve({ code: -1, stdout: Buffer.alloc(0), stderr: err }); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout: Buffer.concat(out), stderr: err }); });
  });
}

export async function findTools() {
  const [probe, mpeg] = await Promise.all([run('ffprobe', ['-version'], 15_000), run('ffmpeg', ['-version'], 15_000)]);
  return { ffprobe: probe.code === 0, ffmpeg: mpeg.code === 0 };
}

export async function tapeDurationMs(abs) {
  const result = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', abs], 60_000);
  const seconds = Number(result.stdout.toString().trim());
  return result.code === 0 && Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null;
}

async function imageSize(abs) {
  const result = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', abs], 60_000);
  try {
    const stream = JSON.parse(result.stdout.toString()).streams?.[0];
    return Number.isSafeInteger(stream?.width) && Number.isSafeInteger(stream?.height) && stream.width > 0 && stream.height > 0 ? { width: stream.width, height: stream.height } : null;
  } catch { return null; }
}

async function frame(abs, filters, outputArgs) {
  return run('ffmpeg', ['-v', 'error', '-noautorotate', '-i', abs, '-frames:v', '1', '-vf', filters.join(','), ...outputArgs, '-'], 120_000);
}

/** The photo's perceptual hash (turned upright first, as the browser does), or null when ffmpeg cannot read it. */
export async function photoHash(abs, orientation) {
  const result = await frame(abs, [...orientationFilters(orientation), 'scale=9:8:flags=area', 'format=gray'], ['-f', 'rawvideo']);
  return result.code === 0 && result.stdout.length === 72 ? dHash(result.stdout) : null;
}

/** JPEG size from its SOF marker. */
export function jpegSize(bytes) {
  let i = 2;
  while (i + 9 < bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1]; const length = bytes.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
}

/** A JPEG of the upright picture, at most `side` px on its long edge and `bytes` bytes (smaller and plainer until it fits). */
async function encodeJpeg(abs, orientation, upright, limit) {
  let scale = Math.min(1, limit.side / Math.max(upright.width, upright.height));
  for (let attempt = 0; attempt < 6; attempt++) {
    const width = Math.max(1, Math.round(upright.width * scale)); const height = Math.max(1, Math.round(upright.height * scale));
    for (const quality of [3, 5, 8]) {
      const result = await frame(abs, [...orientationFilters(orientation), `scale=${width}:${height}:flags=lanczos`], ['-c:v', 'mjpeg', '-q:v', String(quality), '-f', 'image2pipe']);
      if (result.code !== 0 || !result.stdout.length) return null;
      if (result.stdout.length <= limit.bytes) { const size = jpegSize(result.stdout); return size ? { bytes: result.stdout, ...size } : null; }
    }
    scale *= 0.75;
  }
  return null;
}

/**
 * The two JPEGs a photo uploads as, like the app makes them: the original (kept byte for byte when it is already an
 * upright JPEG within 5 MB and 4096 px, otherwise re-encoded upright) and a thumbnail of at most 512 px.
 */
export async function preparePhoto(abs, size, head) {
  const orientation = exifOrientation(head);
  const raw = await imageSize(abs); if (!raw) return null;
  const upright = orientation >= 5 ? { width: raw.height, height: raw.width } : raw;
  const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const keep = isJpeg && size <= ORIGINAL.bytes && Math.max(raw.width, raw.height) <= ORIGINAL.side && orientation === 1;
  const original = keep ? { bytes: await readFile(abs), ...raw } : await encodeJpeg(abs, orientation, upright, ORIGINAL);
  if (!original) return null;
  const thumb = await encodeJpeg(abs, orientation, upright, THUMB);
  if (!thumb) return null;
  return { original, thumb, orientation };
}

// ---------------------------------------------------------------------------------------------------------------
// Cache (so a second scan and the upload reuse the work; it holds paths and JPEGs, kept in the temp folder only)
// ---------------------------------------------------------------------------------------------------------------

export function cacheFolder(folder, override) {
  return override ? path.resolve(override) : path.join(os.tmpdir(), 'eps-cast-intake', sha256Hex(path.resolve(folder)).slice(0, 16));
}
async function readJsonFile(file, fallback) { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; } }

async function pool(items, limit, one) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const i = next++; await one(items[i], i); } }));
}

// ---------------------------------------------------------------------------------------------------------------
// scan
// ---------------------------------------------------------------------------------------------------------------

/** Lists the folder: every file with its fingerprints, and for each usable photo the JPEGs it will upload as. */
export async function listFolder(folder, options = {}) {
  const log = options.log ?? (() => {});
  const cacheDir = cacheFolder(folder, options.cache);
  await mkdir(path.join(cacheDir, 'photos'), { recursive: true });
  const cacheFile = path.join(cacheDir, 'scan.json');
  const cache = await readJsonFile(cacheFile, { version: 1, files: {} });
  if (cache.version !== 1 || typeof cache.files !== 'object') { cache.version = 1; cache.files = {}; }
  const tools = options.tools ?? await findTools();
  const files = await walkFolder(folder);
  if (files.length > MAX_FILES) throw new Error(`${files.length} files: at most ${MAX_FILES} per hand-over. Split the folder and hand over each part.`);
  log(`Reading ${files.length} files${tools.ffmpeg ? '' : ' (ffmpeg not found: photos cannot be prepared and tape lengths are unknown)'}…`);

  const entries = new Array(files.length); const photos = {}; let done = 0;
  await pool(files, options.concurrency ?? Math.max(2, Math.min(8, os.cpus().length)), async (file, i) => {
    const kind = fileKind(file.path);
    const old = cache.files[file.path];
    const fresh = old && old.size === file.size && old.mtimeMs === file.mtimeMs && old.tool === TOOL;
    let entry; let prepared = null;
    if (fresh) ({ entry, prepared } = old);
    else {
      entry = { path: file.path, size: file.size };
      if (file.size > 0 && kind === 'tape' && file.size <= TAPE_MAX_BYTES) {
        if (file.size <= FULL_HASH_LIMIT) entry.sha256 = await sha256File(file.abs); else entry.quick_fingerprint = await quickFingerprint(file.abs, file.size);
        if (tools.ffprobe) { const ms = await tapeDurationMs(file.abs); if (ms) entry.duration_ms = ms; }
      } else if (file.size > 0 && kind === 'photo' && file.size <= PHOTO_MAX_BYTES) {
        entry.sha256 = await sha256File(file.abs);
        if (tools.ffmpeg && tools.ffprobe) {
          const handle = await open(file.abs, 'r'); const head = Buffer.alloc(Math.min(file.size, 128 * 1024));
          try { await handle.read(head, 0, head.length, 0); } finally { await handle.close(); }
          const hash = await photoHash(file.abs, exifOrientation(head)); if (hash) entry.perceptual_hash = hash;
          const made = await preparePhoto(file.abs, file.size, head);
          if (made) {
            const originalSha = sha256Hex(made.original.bytes); const thumbSha = sha256Hex(made.thumb.bytes);
            await writeFile(path.join(cacheDir, 'photos', `${originalSha}.jpg`), made.original.bytes);
            await writeFile(path.join(cacheDir, 'photos', `${thumbSha}.jpg`), made.thumb.bytes);
            prepared = { size_bytes: made.original.bytes.length, sha256: originalSha, width: made.original.width, height: made.original.height,
              thumb_size_bytes: made.thumb.bytes.length, thumb_sha256: thumbSha, thumb_width: made.thumb.width, thumb_height: made.thumb.height };
          }
        }
      }
      cache.files[file.path] = { size: file.size, mtimeMs: file.mtimeMs, tool: TOOL, entry, prepared };
    }
    entries[i] = entry; if (prepared) photos[file.path] = prepared;
    if (++done % 100 === 0) log(`  ${done} of ${files.length} read`);
  });
  for (const key of Object.keys(cache.files)) if (!files.some(f => f.path === key)) delete cache.files[key];
  await writeFile(cacheFile, JSON.stringify(cache));
  return { listing: { version: 1, tool: TOOL, files: entries, photos }, cacheDir, tools };
}

// ---------------------------------------------------------------------------------------------------------------
// The server (only the two ticket routes)
// ---------------------------------------------------------------------------------------------------------------

export function serverOrigin(value) {
  let url; try { url = new URL(value); } catch { throw new Error('--server must be the Studio address, like https://studio.example.com'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) throw new Error('--server must use https.');
  return url.origin;
}

async function ticketCall(server, ticket, method, route, body, fetchImpl = fetch) {
  const response = await fetchImpl(`${server}/api/v1/cast-intake-tickets/${route}`, {
    method, headers: { 'X-EPS-Intake-Ticket': ticket, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
    redirect: 'error', signal: AbortSignal.timeout(120_000) });
  const parsed = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${parsed?.error?.message ?? `The Studio answered ${response.status}.`}${parsed?.error?.code ? ` (${parsed.error.code})` : ''}`);
  return parsed?.data ?? parsed;
}

export async function scan(folder, options) {
  const log = options.log ?? console.log;
  const { listing, cacheDir } = await listFolder(folder, { ...options, log });
  const tapes = listing.files.filter(f => fileKind(f.path) === 'tape').length; const photoCount = listing.files.filter(f => fileKind(f.path) === 'photo').length;
  const prepared = Object.keys(listing.photos).length;
  const summary = `${listing.files.length} files: ${tapes} tapes, ${photoCount} photos (${prepared} ready to upload), ${listing.files.length - tapes - photoCount} other.`;
  if (options.out) { await writeFile(options.out, JSON.stringify(listing)); log(`${summary}\nListing written to ${options.out}. Nothing was sent.`); return { listing, cacheDir }; }
  const ticket = await ticketCall(serverOrigin(options.server), options.ticket, 'PUT', 'listing', listing, options.fetch);
  log(`${summary}\nHanded over (${ticket.files} files). Tell Claude the folder is listed; it checks it with check_cast_files.`);
  return { listing, cacheDir, ticket };
}

// ---------------------------------------------------------------------------------------------------------------
// upload
// ---------------------------------------------------------------------------------------------------------------

function checkUploadUrl(value, label) {
  let url; try { url = new URL(value); } catch { throw new Error(`The ${label} address is not a URL.`); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:') || url.username || url.password) throw new Error(`The ${label} address is not a storage address.`);
  return url;
}
function base64(text) { return Buffer.from(String(text), 'utf8').toString('base64'); }
function cleanHeaders(headers) {
  const out = {};
  for (const [key, value] of Object.entries(headers ?? {})) if (typeof value === 'string' && /^[A-Za-z0-9-]{1,64}$/u.test(key) && !/[\r\n]/u.test(value)) out[key] = value;
  return out;
}

/** One tape, resumably (tus 1.0). A rerun picks the transfer up where its confirmed offset is. */
export async function sendTape(abs, size, tus, resume, fetchImpl = fetch) {
  const endpoint = checkUploadUrl(tus.upload_url, 'tape upload');
  const headers = { ...cleanHeaders(tus.upload_headers), 'Tus-Resumable': '1.0.0' };
  const chunk = Number.isSafeInteger(tus.chunk_size) && tus.chunk_size > 0 && tus.chunk_size <= 64 * MIB ? tus.chunk_size : TUS_CHUNK;
  const call = (url, method, extra = {}, body) => fetchImpl(url, { method, headers: { ...headers, ...extra }, body, redirect: 'error', signal: AbortSignal.timeout(180_000) });
  let location = resume.resource ? new URL(resume.resource, endpoint) : null; let offset = 0;
  if (location) {
    const head = await call(location.href, 'HEAD');
    if (head.ok && head.headers.get('Upload-Length') === String(size)) offset = Number(head.headers.get('Upload-Offset') ?? 'NaN');
    else location = null;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > size) { location = null; offset = 0; }
  }
  if (!location) {
    const metadata = Object.entries(tus.upload_metadata ?? {}).filter(([, v]) => typeof v === 'string').map(([k, v]) => `${k} ${base64(v)}`).join(',');
    const created = await call(endpoint.href, 'POST', { 'Upload-Length': String(size), 'Upload-Metadata': metadata });
    if (created.status === 409) return { state: 'sent', message: 'Storage already holds this file.' };
    if (created.status !== 201 || !created.headers.get('Location')) throw new Error(`Storage refused the tape (${created.status}).`);
    location = new URL(created.headers.get('Location'), endpoint);
    if (location.origin !== endpoint.origin) throw new Error('Storage answered with an address elsewhere.');
    resume.resource = location.pathname; offset = 0; resume.save?.();
  }
  const handle = await open(abs, 'r');
  try {
    while (offset < size) {
      const length = Math.min(chunk, size - offset); const body = Buffer.alloc(length); await handle.read(body, 0, length, offset);
      const response = await call(location.href, 'PATCH', { 'Upload-Offset': String(offset), 'Content-Type': 'application/offset+octet-stream' }, body);
      if (response.status === 404 || response.status === 410) throw new Error('This upload expired. Ask Claude to run bring_in_cast {step: "start"} again for fresh targets.');
      if (response.status !== 204 && response.status !== 200) throw new Error(`Storage stopped the tape at ${offset} bytes (${response.status}). Run upload again to resume.`);
      const next = Number(response.headers.get('Upload-Offset') ?? 'NaN');
      if (!Number.isSafeInteger(next) || next <= offset || next > size) throw new Error('Storage answered with a wrong offset. Run upload again to resume.');
      offset = next;
    }
  } finally { await handle.close(); }
  return { state: 'sent' };
}

async function putObject(url, body, headers, fetchImpl = fetch) {
  const target = checkUploadUrl(url, 'photo upload');
  const response = await fetchImpl(target.href, { method: 'PUT', body, headers: { 'Content-Type': 'image/jpeg', ...cleanHeaders(headers) }, redirect: 'error', signal: AbortSignal.timeout(120_000) });
  // Sent before: the object is already stored, and finishing checks its bytes.
  if (!response.ok && response.status !== 409) throw new Error(`Photo storage refused the file (${response.status}).`);
}

export async function upload(folder, options) {
  const log = options.log ?? console.log; const fetchImpl = options.fetch ?? fetch;
  const server = serverOrigin(options.server);
  const ticket = await ticketCall(server, options.ticket, 'GET', 'targets', undefined, fetchImpl);
  const targets = Array.isArray(ticket.targets) ? ticket.targets : [];
  const cacheDir = cacheFolder(folder, options.cache);
  await mkdir(cacheDir, { recursive: true });
  const cache = await readJsonFile(path.join(cacheDir, 'scan.json'), { files: {} });
  const resumeFile = path.join(cacheDir, `upload-${ticket.ticket_id}.json`);
  const resumes = await readJsonFile(resumeFile, {});
  let saving = Promise.resolve();
  const save = () => { saving = saving.then(() => writeFile(resumeFile, JSON.stringify(resumes))).catch(() => {}); };
  const results = [];
  const pending = targets.filter(t => t && t.status === 'open');
  const report = (target, state, message) => { results.push({ path: target.path, kind: target.kind, state, ...(message ? { message } : {}) }); };
  for (const target of targets) if (target && target.status !== 'open') report(target, target.status, target.message);
  log(`${pending.length} files to send (${pending.filter(t => t.kind === 'tape').length} tapes, ${pending.filter(t => t.kind === 'photo').length} photos).`);

  const one = async target => {
    try {
      if (typeof target.path !== 'string' || ignoredPath(target.path) || target.path.split('/').some(part => part === '..' || part === '')) throw new Error('Not a path in this folder.');
      const parts = target.path.split('/');
      if (parts[0] !== path.basename(folder) || parts.length < 2) throw new Error('Not a path in this folder.');
      const abs = path.join(folder, ...parts.slice(1));
      const info = await stat(abs).catch(() => null);
      if (!info?.isFile()) throw new Error('The file is no longer in the folder.');
      const cached = cache.files?.[target.path];
      if (target.kind === 'tape') {
        if (!target.tus?.upload_url) throw new Error('No upload address. Ask Claude to run bring_in_cast {step: "start"} again.');
        if (cached && cached.size !== info.size) throw new Error('The file changed after the scan. Scan the folder again.');
        resumes[target.path] ??= {}; const resume = resumes[target.path]; resume.save = save;
        const result = await sendTape(abs, info.size, target.tus, resume, fetchImpl); delete resume.save; save();
        report(target, result.state, result.message);
      } else {
        const prepared = cached?.prepared;
        if (!prepared || cached.size !== info.size || cached.mtimeMs !== Math.floor(info.mtimeMs)) throw new Error('The photo changed after the scan, or was not prepared. Scan the folder again.');
        if (!target.photo?.original_url || !target.photo?.thumb_url) throw new Error('No upload address. Ask Claude to run bring_in_cast {step: "start"} again.');
        const [original, thumb] = await Promise.all([readFile(path.join(cacheDir, 'photos', `${prepared.sha256}.jpg`)), readFile(path.join(cacheDir, 'photos', `${prepared.thumb_sha256}.jpg`))])
          .catch(() => { throw new Error('The prepared JPEGs are gone from the temp folder. Scan the folder again.'); });
        if (sha256Hex(original) !== prepared.sha256 || sha256Hex(thumb) !== prepared.thumb_sha256) throw new Error('The prepared JPEGs changed. Scan the folder again.');
        await Promise.all([putObject(target.photo.original_url, original, target.photo.upload_headers, fetchImpl), putObject(target.photo.thumb_url, thumb, target.photo.upload_headers, fetchImpl)]);
        report(target, 'sent');
      }
    } catch (error) { report(target, 'failed', error instanceof Error ? error.message : String(error)); }
    const sent = results.filter(r => r.state === 'sent').length;
    if (sent && sent % 25 === 0) log(`  ${sent} of ${pending.length} sent`);
  };
  await Promise.all([pool(pending.filter(t => t.kind === 'tape'), options.tapes ?? 3, one), pool(pending.filter(t => t.kind !== 'tape'), options.photos ?? 6, one)]);
  await saving;
  const reportFile = path.join(cacheDir, `upload-report-${ticket.ticket_id}.json`);
  await writeFile(reportFile, JSON.stringify({ ticket_id: ticket.ticket_id, at: new Date().toISOString(), results }, null, 1));
  const sent = results.filter(r => r.state === 'sent').length; const failed = results.filter(r => r.state === 'failed');
  log(`${sent} sent, ${failed.length} failed, ${results.length - sent - failed.length} not needed. Report: ${reportFile}`);
  for (const f of failed.slice(0, 20)) log(`  failed: ${f.path} — ${f.message}`);
  log(failed.length ? 'Run upload again to retry the failed files, then tell Claude to finish.' : 'Tell Claude the files are sent; it finishes with bring_in_cast {step: "finish"}.');
  return { results, reportFile };
}

// ---------------------------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------------------------

export function parseArgs(argv) {
  const [command, folder, ...rest] = argv; const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const key = rest[i]; if (!key.startsWith('--')) throw new Error(`Unexpected argument: ${key}`);
    const value = rest[i + 1]; if (value === undefined || value.startsWith('--')) throw new Error(`${key} needs a value.`);
    flags[key.slice(2)] = value; i++;
  }
  if (!['scan', 'upload'].includes(command) || !folder) throw new Error('Usage: cast-folder.mjs scan|upload "<folder>" --server <origin> --ticket <ticket>   (scan also: --out listing.json)');
  for (const key of Object.keys(flags)) if (!['server', 'ticket', 'out', 'cache'].includes(key)) throw new Error(`Unknown option --${key}.`);
  const ticket = flags.ticket ?? process.env.EPS_INTAKE_TICKET;
  if (!(command === 'scan' && flags.out)) {
    if (!flags.server) throw new Error('--server is needed (the Studio address Claude gave).');
    if (!ticket || !/^cit_[A-Za-z0-9_-]{43}$/u.test(ticket)) throw new Error('--ticket is needed: the cit_… ticket from bring_in_cast {step: "ticket"}.');
  }
  return { command, folder: path.resolve(folder), server: flags.server, ticket, out: flags.out, cache: flags.cache };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const info = await stat(args.folder).catch(() => null);
  if (!info?.isDirectory()) throw new Error(`Not a folder: ${args.folder}`);
  if (args.command === 'scan') await scan(args.folder, args); else await upload(args.folder, args);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); });
}
