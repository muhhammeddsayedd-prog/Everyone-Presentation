import { createHash } from 'node:crypto';
import { AUTO_FRAMES } from './video-auto.ts';
import { SUBJECT_DETECTOR } from './portrait-subject.ts';
import { runOwnedNativeMedia } from './video-container.ts';
import { jpegSize, validateVideoInput } from './video-native.ts';
import { VIDEO_LIMITS, VideoPreparationError, type VideoDisplayGeometry, type VideoInput } from './video-types.ts';

/** Package J, worker side: sends one tape to the native video_auto task and checks every byte of what comes back
 * before anything is stored. A frame must be a JPEG of the tape's display size whose SHA-256 matches, inside the tape's
 * duration, with a detected face; anything else rejects the whole result (the job fails; nothing is written). */
export interface AutoFrameOut {
  timestamp_ms: number; width: number; height: number; sha256: string; bytes: Uint8Array; quality_flags: string[];
  face: { box: [number, number, number, number]; score: number; faces: number }; sharpness: { frame: number; face: number }; score: number; tier: 'strict' | 'relaxed';
}
export interface AutoFramesOut {
  source_asset_id: string; source_sha256: string; duration_ms: number; display_geometry: VideoDisplayGeometry; ffmpeg_version: string;
  considered: number; with_face: number; frames: AutoFrameOut[]; warnings: string[];
}
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown, low: number, high: number): value is number => Number.isSafeInteger(value) && Number(value) >= low && Number(value) <= high;
const finite = (value: unknown, low: number, high: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;
function fail(code = 'VIDEO_PROCESS_FAILED'): never { throw new VideoPreparationError(code); }
const RESULT_KEYS = ['considered', 'detector_version', 'display_geometry', 'ffmpeg_version', 'frames', 'implementation_version', 'model_sha256', 'probe', 'source_asset_id', 'source_sha256', 'warnings', 'with_face'];
const FRAME_KEYS = ['bytes', 'face', 'height', 'quality', 'quality_flags', 'score', 'sha256', 'sharpness', 'size_bytes', 'tier', 'timestamp_ms', 'width'];

export function parseAutoFramesResult(text: string, input: Pick<VideoInput, 'source_asset_id' | 'bytes'>): AutoFramesOut {
  let envelope: unknown; try { envelope = JSON.parse(text); } catch { fail(); }
  if (!object(envelope)) fail();
  if (envelope.ok === false && typeof envelope.code === 'string' && /^VIDEO_[A-Z_]{1,80}$/u.test(envelope.code)) fail(envelope.code);
  const value = envelope.result;
  if (envelope.ok !== true || !object(value) || Object.keys(value).sort().join(',') !== RESULT_KEYS.join(',')) fail();
  if (value.source_asset_id !== input.source_asset_id || value.source_sha256 !== hash(input.bytes) || value.implementation_version !== AUTO_FRAMES.version
    || value.detector_version !== SUBJECT_DETECTOR.version || value.model_sha256 !== SUBJECT_DETECTOR.model_sha256
    || typeof value.ffmpeg_version !== 'string' || !/^ffmpeg version [\w.+:~-]{1,100} /u.test(value.ffmpeg_version)
    || !integer(value.considered, 0, AUTO_FRAMES.candidates * 2) || !integer(value.with_face, 0, Number(value.considered))
    || !Array.isArray(value.warnings) || value.warnings.length > 8 || value.warnings.some(warning => typeof warning !== 'string' || !/^[A-Z][A-Z0-9_]{1,63}$/u.test(warning))
    || !object(value.probe) || !integer(value.probe.duration_ms, 1, VIDEO_LIMITS.maximumDurationMs) || !Array.isArray(value.frames) || value.frames.length > AUTO_FRAMES.maximum
    || value.frames.length > Number(value.with_face)) fail();
  const geometry = value.display_geometry;
  if (!object(geometry) || Object.keys(geometry).sort().join(',') !== 'display_aspect_ratio,height,sample_aspect_ratio,width' || !integer(geometry.width, 1, 1280) || !integer(geometry.height, 1, 1280)
    || !['sample_aspect_ratio', 'display_aspect_ratio'].every(key => { const ratio = geometry[key]; return object(ratio) && Object.keys(ratio).sort().join(',') === 'denominator,numerator' && integer(ratio.numerator, 1, Number.MAX_SAFE_INTEGER) && integer(ratio.denominator, 1, Number.MAX_SAFE_INTEGER); })) fail();
  const duration = Number(value.probe.duration_ms); const seen = new Set<string>(); let previous = -1;
  const frames = (value.frames as unknown[]).map(raw => {
    if (!object(raw) || Object.keys(raw).sort().join(',') !== FRAME_KEYS.join(',') || typeof raw.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(raw.sha256) || seen.has(raw.sha256)
      || !integer(raw.timestamp_ms, 0, duration - 1) || Number(raw.timestamp_ms) <= previous || raw.width !== geometry.width || raw.height !== geometry.height
      || !Array.isArray(raw.quality_flags) || raw.quality_flags.length || !object(raw.face) || !Array.isArray(raw.face.box) || raw.face.box.length !== 4
      || !raw.face.box.every(v => finite(v, 0, 1000)) || !integer(raw.face.score, AUTO_FRAMES.minimumFaceScore, 1000) || !integer(raw.face.faces, 1, 50)
      || !object(raw.sharpness) || !finite(raw.sharpness.frame, 0, 1e9) || !finite(raw.sharpness.face, AUTO_FRAMES.absoluteFaceSharpness, 1e9)
      || !finite(raw.score, -1, 2) || !['strict', 'relaxed'].includes(String(raw.tier)) || typeof raw.bytes !== 'string' || raw.bytes.length > Math.ceil(VIDEO_LIMITS.maximumFrameBytes * 4 / 3) + 4) fail();
    const bytes = Buffer.from(raw.bytes, 'base64');
    if (!bytes.length || bytes.length > VIDEO_LIMITS.maximumFrameBytes || bytes.toString('base64') !== raw.bytes || hash(bytes) !== raw.sha256 || raw.size_bytes !== bytes.length) fail();
    const size = jpegSize(bytes); if (size.width !== geometry.width || size.height !== geometry.height) fail();
    seen.add(raw.sha256); previous = Number(raw.timestamp_ms);
    return { timestamp_ms: Number(raw.timestamp_ms), width: size.width, height: size.height, sha256: raw.sha256, bytes: new Uint8Array(bytes), quality_flags: [],
      face: { box: raw.face.box.map(Number) as AutoFrameOut['face']['box'], score: Number(raw.face.score), faces: Number(raw.face.faces) },
      sharpness: { frame: Number(raw.sharpness.frame), face: Number(raw.sharpness.face) }, score: Number(raw.score), tier: raw.tier as AutoFrameOut['tier'] };
  });
  return { source_asset_id: input.source_asset_id, source_sha256: value.source_sha256 as string, duration_ms: duration, display_geometry: geometry as unknown as VideoDisplayGeometry,
    ffmpeg_version: value.ffmpeg_version as string, considered: Number(value.considered), with_face: Number(value.with_face), frames, warnings: [...value.warnings as string[]] };
}

/** One native video_auto run: fixed protocol, pinned image, no network inside. */
export async function findAutoFramesIsolated(input: VideoInput, options: { imageId: string; signal?: AbortSignal }): Promise<AutoFramesOut> {
  validateVideoInput(input);
  const payload = JSON.stringify({ source_asset_id: input.source_asset_id, mime_type: input.mime_type, bytes: Buffer.from(input.bytes).toString('base64') });
  return parseAutoFramesResult(await runOwnedNativeMedia(payload, { imageId: options.imageId, signal: options.signal, operation: 'video_auto' }), input);
}
