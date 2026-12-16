// c18 Bring in cast: fingerprints made in the browser before anything uploads, and the JPEGs a photo uploads as.
// Hashing uses crypto.subtle and decoding uses createImageBitmap; both run off the page's main thread.
import { dHash, fileKind } from '../../../../packages/domain/src/cast-intake';
import type { PickedFile } from './folder';
import { md5Hex } from './md5';

const MIB = 1024 * 1024;
/** Tapes up to this size are hashed whole (the hash the library stores); larger ones get the quick fingerprint. */
export const FULL_HASH_LIMIT = 64 * MIB;

export function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
}
export async function sha256Hex(data: ArrayBuffer | Blob): Promise<string> {
  const bytes = data instanceof Blob ? await data.arrayBuffer() : data;
  return hex(await crypto.subtle.digest('SHA-256', bytes));
}

/** sha256 of size (8-byte big-endian) || first 1 MiB || last 1 MiB: the c18 quick fingerprint (media_assets.quick_fingerprint). */
export async function quickFingerprint(file: Blob): Promise<string> {
  const size = new Uint8Array(8); new DataView(size.buffer).setBigUint64(0, BigInt(file.size));
  const head = await file.slice(0, Math.min(MIB, file.size)).arrayBuffer();
  const tail = await file.slice(Math.max(0, file.size - MIB)).arrayBuffer();
  return sha256Hex(await new Blob([size, head, tail]).arrayBuffer());
}

/** The 72 grey values of an image drawn at 9×8 (Rec. 601 luma). */
export function greyPixels(rgba: ArrayLike<number>): number[] {
  const grey: number[] = [];
  for (let i = 0; i < 72; i++) grey.push(Math.round(0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!));
  return grey;
}

function canvas(width: number, height: number): OffscreenCanvas { return new OffscreenCanvas(width, height); }

/** Perceptual hash of a photo, or null when the browser cannot decode it (HEIC in most browsers). */
export async function photoHash(file: Blob): Promise<string | null> {
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { resizeWidth: 9, resizeHeight: 8, resizeQuality: 'high' });
    const board = canvas(9, 8); const context = board.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, 9, 8);
    return dHash(greyPixels(context.getImageData(0, 0, 9, 8).data));
  } catch { return null; } finally { bitmap?.close(); }
}

/** A tape's length from its metadata, or null (unreadable, or slower than the timeout). */
export function tapeDuration(file: Blob, timeoutMs = 8000): Promise<number | null> {
  return new Promise(resolve => {
    const video = document.createElement('video'); const url = URL.createObjectURL(file);
    const done = (value: number | null) => { clearTimeout(timer); URL.revokeObjectURL(url); video.removeAttribute('src'); video.load(); resolve(value); };
    const timer = setTimeout(() => done(null), timeoutMs);
    video.preload = 'metadata'; video.muted = true;
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration * 1000) : null);
    video.onerror = () => done(null);
    video.src = url;
  });
}

export interface Fingerprint { path: string; size: number; sha256?: string; quick_fingerprint?: string; perceptual_hash?: string; duration_ms?: number }

/**
 * Fingerprints for a whole folder, a few files at a time. Tapes: whole-file sha256 up to 64 MiB, the quick fingerprint
 * above, and their length. Photos: sha256 (repeats inside the folder) and the perceptual hash. Other files: size only.
 */
export async function fingerprintFiles(files: readonly PickedFile[], onProgress?: (done: number, total: number) => void, parallel = 4, signal?: AbortSignal): Promise<Fingerprint[]> {
  const out: Fingerprint[] = new Array(files.length); let next = 0; let done = 0;
  async function one(picked: PickedFile): Promise<Fingerprint> {
    const kind = fileKind(picked.path.split('/').at(-1) ?? '');
    const base: Fingerprint = { path: picked.path, size: picked.file.size };
    if (!picked.file.size) return base;
    if (kind === 'tape' && picked.file.size <= 256 * MIB) {
      const [digest, duration] = await Promise.all([
        picked.file.size <= FULL_HASH_LIMIT ? sha256Hex(picked.file).then(sha256 => ({ sha256 })) : quickFingerprint(picked.file).then(quick_fingerprint => ({ quick_fingerprint })),
        tapeDuration(picked.file),
      ]);
      return { ...base, ...digest, ...(duration !== null ? { duration_ms: duration } : {}) };
    }
    if (kind === 'photo' && picked.file.size <= 40 * MIB) {
      const [sha256, perceptual] = await Promise.all([sha256Hex(picked.file), photoHash(picked.file)]);
      return { ...base, sha256, ...(perceptual ? { perceptual_hash: perceptual } : {}) };
    }
    return base;
  }
  await Promise.all(Array.from({ length: Math.min(parallel, files.length) }, async () => {
    while (next < files.length) {
      signal?.throwIfAborted();
      const i = next++;
      try { out[i] = await one(files[i]!); } catch { out[i] = { path: files[i]!.path, size: files[i]!.file.size }; }
      onProgress?.(++done, files.length);
    }
  }));
  return out;
}

export interface PreparedJpeg { blob: Blob; width: number; height: number; sha256: string; md5: string }

async function encode(bitmap: ImageBitmap, maxSide: number, maxBytes: number): Promise<{ blob: Blob; width: number; height: number }> {
  let scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  for (let attempt = 0; attempt < 6; attempt++) {
    const width = Math.max(1, Math.round(bitmap.width * scale)); const height = Math.max(1, Math.round(bitmap.height * scale));
    const board = canvas(width, height); const context = board.getContext('2d');
    if (!context) throw new Error('This browser cannot prepare photos.');
    context.drawImage(bitmap, 0, 0, width, height);
    for (const quality of [0.9, 0.82, 0.72]) {
      const blob = await board.convertToBlob({ type: 'image/jpeg', quality });
      if (blob.size <= maxBytes) return { blob, width, height };
    }
    scale *= 0.75;
  }
  throw new Error('This photo could not be made small enough.');
}

/**
 * The two JPEGs a photo uploads as: the original (kept byte for byte when it is already a JPEG within 5 MB and 4096 px;
 * otherwise re-encoded) and a thumbnail (at most 512 px). Orientation from EXIF is applied when re-encoding.
 */
export async function preparePhoto(file: Blob, thumbSide = 512): Promise<{ original: PreparedJpeg; thumb: PreparedJpeg }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const head = new Uint8Array(await file.slice(0, 3).arrayBuffer());
    const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    // A JPEG with an EXIF rotation would show turned once re-encoded elsewhere; the stored original keeps its bytes and
    // its EXIF, which browsers honour, so its stored width/height are the decoded (rotated) ones only when re-encoded.
    const keep = isJpeg && file.size <= 5 * MIB && Math.max(bitmap.width, bitmap.height) <= 4096 && !(await rotated(file));
    const original = keep ? { blob: file, width: bitmap.width, height: bitmap.height } : await encode(bitmap, 4096, 5 * MIB);
    const thumb = await encode(bitmap, thumbSide, 1 * MIB);
    const [originalBytes, thumbBytes] = await Promise.all([original.blob.arrayBuffer(), thumb.blob.arrayBuffer()]);
    const [originalSha, thumbSha] = await Promise.all([sha256Hex(originalBytes), sha256Hex(thumbBytes)]);
    return { original: { ...original, sha256: originalSha, md5: md5Hex(new Uint8Array(originalBytes)) }, thumb: { ...thumb, sha256: thumbSha, md5: md5Hex(new Uint8Array(thumbBytes)) } };
  } finally { bitmap.close(); }
}

/** True when a JPEG's EXIF orientation turns it (5-8: width and height swap; 2-4: flipped). Re-encoding bakes it in. */
export async function rotated(file: Blob): Promise<boolean> {
  const bytes = new Uint8Array(await file.slice(0, 128 * 1024).arrayBuffer());
  const view = new DataView(bytes.buffer);
  let i = 2;
  while (i + 4 < bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1]!; const length = view.getUint16(i + 2);
    if (marker === 0xe1 && bytes[i + 4] === 0x45 && bytes[i + 5] === 0x78 && bytes[i + 6] === 0x69 && bytes[i + 7] === 0x66) {
      const tiff = i + 10; if (tiff + 8 > bytes.length) return false;
      const little = bytes[tiff] === 0x49;
      const u16 = (at: number) => view.getUint16(at, little); const u32 = (at: number) => view.getUint32(at, little);
      const ifd = tiff + u32(tiff + 4); if (ifd + 2 > bytes.length) return false;
      const count = u16(ifd);
      for (let n = 0; n < count; n++) {
        const entry = ifd + 2 + n * 12; if (entry + 12 > bytes.length) return false;
        if (u16(entry) === 0x0112) return u16(entry + 8) > 1;
      }
      return false;
    }
    if (marker === 0xda || length < 2) return false;
    i += 2 + length;
  }
  return false;
}
