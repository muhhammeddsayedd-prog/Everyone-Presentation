import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AUTO_FRAMES, candidateSelect, laplacianVariance, pickAutoFrames, qualityFlags, qualityFromRaster, type AutoCandidate, type AutoChoice, type FaceBox, type GreyRaster } from './video-auto.ts';
import { videoDisplayGeometry } from './video-geometry.ts';
import { fileBytes, inputArgs, jpegSize, native, parseVideoProbe, validateVideoInput } from './video-native.ts';
import { VIDEO_LIMITS, VideoPreparationError, type VideoDisplayGeometry, type VideoInput, type VideoProbe } from './video-types.ts';

/** Package J native task body: runs only inside the network-less media sandbox (or the local media container).
 * One decoding pass over the tape (key frames first; every frame only when the tape has too few key frames) selects
 * up to AUTO_FRAMES.candidates real frames by time and by scene change. Each is measured (exposure, detail, sharpness
 * of the face) and checked with the pinned face detector, and up to twelve are returned with their bytes. */
export interface AutoFaceImage { media_ref: string; asset_id: string; sha256: string; width: number; height: number; bytes: Uint8Array }
export interface AutoFaceResult { media_ref: string; status: 'found' | 'none'; face: number[] | null; score: number | null; faces: number }
export type AutoFaceDetector = (images: AutoFaceImage[]) => Promise<AutoFaceResult[]>;
export interface AutoFrame extends Omit<AutoChoice, 'face'> { bytes: Uint8Array; face: NonNullable<AutoChoice['face']> }
export interface AutoFramesResult {
  source_asset_id: string; source_sha256: string; probe: VideoProbe; display_geometry: VideoDisplayGeometry; ffmpeg_version: string;
  implementation_version: typeof AUTO_FRAMES.version; considered: number; with_face: number; frames: AutoFrame[]; warnings: string[];
}
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function bad(code: string): never { throw new VideoPreparationError(code); }

/** Face box grown by a tenth on each side (hairline, jaw), clamped to the frame. */
function around(box: FaceBox): FaceBox {
  const dx = box[2] / 10; const dy = box[3] / 10; const x = Math.max(0, box[0] - dx); const y = Math.max(0, box[1] - dy);
  return [x, y, Math.min(1000, box[0] + box[2] + dx) - x, Math.min(1000, box[1] + box[3] + dy) - y];
}

export async function findAutoFramesNative(input: VideoInput, detect: AutoFaceDetector, signal?: AbortSignal): Promise<AutoFramesResult> {
  validateVideoInput(input);
  if (process.platform !== 'linux') bad('VIDEO_CONTAINER_REQUIRED');
  const deadline = AbortSignal.timeout(VIDEO_LIMITS.maximumProcessMs); const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const root = await realpath(tmpdir()); const directory = await mkdtemp(path.join(root, 'eps-auto-'));
  const original = path.join(directory, 'original.bin');
  try {
    await writeFile(original, input.bytes, { flag: 'wx', mode: 0o600 });
    const rawProbe = await native('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-format_whitelist', 'mov,matroska,webm', '-show_format', '-show_streams', '-of', 'json', original], combined);
    let envelope: unknown; try { envelope = JSON.parse(rawProbe.stdout.toString('utf8')); } catch { bad('VIDEO_UNREADABLE'); }
    const probe = parseVideoProbe(envelope); const geometry = videoDisplayGeometry(envelope, probe);
    const warnings: string[] = []; const decoded: { file: string; timestamp_ms: number; bytes: Uint8Array; sha256: string }[] = [];
    async function pass(prefix: 'key' | 'all') {
      const pattern = path.join(directory, `${prefix}-%02d.jpg`);
      const output = await native('ffmpeg', [...inputArgs, ...(prefix === 'key' ? ['-skip_frame', 'nokey'] : []), '-i', original, '-an',
        '-vf', `select=${candidateSelect(probe.duration_ms)},showinfo,scale=${geometry.width}:${geometry.height},setsar=1`,
        '-fps_mode', 'vfr', '-frames:v', String(AUTO_FRAMES.candidates), '-q:v', '3', '-fs', String(64 * 1024 * 1024), pattern], combined);
      const stamps = [...output.stderr.matchAll(/\bn:\s*\d+\s+pts:\s*[-\d]+\s+pts_time:([\d.e+-]+)/gu)].map(match => Math.round(Number(match[1]) * 1000));
      for (let index = 0; index < Math.min(stamps.length, AUTO_FRAMES.candidates); index++) {
        const file = path.join(directory, `${prefix}-${String(index + 1).padStart(2, '0')}.jpg`); const timestamp_ms = stamps[index];
        if (!Number.isSafeInteger(timestamp_ms) || timestamp_ms < 0 || timestamp_ms >= probe.duration_ms) continue;
        let bytes: Uint8Array; try { bytes = await fileBytes(file, VIDEO_LIMITS.maximumFrameBytes); } catch { continue; }
        const size = jpegSize(bytes); if (size.width !== geometry.width || size.height !== geometry.height) bad('VIDEO_FRAME_INVALID');
        const sha256 = hash(bytes);
        if (decoded.some(frame => frame.sha256 === sha256 || Math.abs(frame.timestamp_ms - timestamp_ms) < 100)) continue;
        decoded.push({ file, timestamp_ms, bytes, sha256 });
      }
    }
    try { await pass('key'); } catch (error) { if (combined.aborted) throw error; warnings.push('KEY_FRAME_PASS_FAILED'); }
    // Too few key frames for a choice (a long-GOP recording): decode every frame once instead.
    if (decoded.length < 12 && probe.duration_ms >= 3000) {
      try { await pass('all'); warnings.push('FULL_DECODE_USED'); } catch (error) { if (combined.aborted) throw error; warnings.push('FRAME_PREPARATION_FAILED'); }
    }
    if (!decoded.length) bad('VIDEO_DECODE_FAILED');
    decoded.sort((a, b) => a.timestamp_ms - b.timestamp_ms);
    const rasterWidth = AUTO_FRAMES.rasterWidth; const rasterHeight = Math.max(4, Math.round(rasterWidth * geometry.height / geometry.width / 2) * 2);
    const rasters: GreyRaster[] = [];
    for (const frame of decoded) {
      const grey = await native('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '1', '-filter_threads', '1', '-i', frame.file, '-vf', `scale=${rasterWidth}:${rasterHeight}:flags=area,format=gray`,
        '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'], combined, rasterWidth * rasterHeight);
      if (grey.stdout.length !== rasterWidth * rasterHeight) bad('VIDEO_FRAME_INVALID');
      rasters.push({ width: rasterWidth, height: rasterHeight, pixels: new Uint8Array(grey.stdout) });
    }
    const faces = await detect(decoded.map((frame, index) => ({ media_ref: `m${index + 1}`, asset_id: randomUUID(), sha256: frame.sha256, width: geometry.width, height: geometry.height, bytes: frame.bytes })));
    if (!Array.isArray(faces) || faces.length !== decoded.length || faces.some((face, index) => face.media_ref !== `m${index + 1}`)) bad('VIDEO_PROCESS_FAILED');
    const candidates: AutoCandidate[] = decoded.map((frame, index) => {
      const quality = qualityFromRaster(rasters[index]); const result = faces[index];
      const face = result.status === 'found' && Array.isArray(result.face) && result.face.length === 4 && typeof result.score === 'number'
        ? { box: result.face.map(Number) as FaceBox, score: result.score, faces: result.faces } : null;
      return { timestamp_ms: frame.timestamp_ms, sha256: frame.sha256, width: geometry.width, height: geometry.height, size_bytes: frame.bytes.length, quality, quality_flags: qualityFlags(quality),
        sharpness: { frame: laplacianVariance(rasters[index]), face: face ? laplacianVariance(rasters[index], around(face.box)) : null }, face };
    });
    const pick = pickAutoFrames(candidates, probe.duration_ms);
    const bytes = new Map(decoded.map(frame => [frame.sha256, frame.bytes]));
    const version = (await native('ffmpeg', ['-version'], combined)).stdout.toString('utf8').split('\n')[0];
    return { source_asset_id: input.source_asset_id, source_sha256: hash(input.bytes), probe, display_geometry: geometry, ffmpeg_version: version, implementation_version: AUTO_FRAMES.version,
      considered: pick.considered, with_face: pick.with_face, warnings: [...new Set([...warnings, ...pick.warnings])],
      frames: pick.chosen.map(choice => ({ ...choice, face: choice.face!, bytes: bytes.get(choice.sha256)! })) };
  } finally {
    // This exact directory was created above; no uploaded value names a target.
    const owned = await realpath(directory);
    if (path.dirname(owned) !== root || !path.basename(owned).startsWith('eps-auto-')) bad('VIDEO_TEMP_OWNERSHIP_INVALID');
    await rm(owned, { recursive: true, force: true });
  }
}
