import { frameQuality, hashDistance } from './video-quality.ts';
import type { RealFrame } from './video-types.ts';

/** Package J (2026-12-08): background "Auto" frames. Pure scoring and choice, shared by the native task and tests.
 * Every candidate is a real decoded frame of the tape; this module only measures and ranks them. Nothing here
 * identifies a person: the face box comes from the pinned detector and is used for position, size and sharpness. */
export const AUTO_FRAMES = Object.freeze({
  version: 'frame-auto.v1' as const,
  minimum: 6, maximum: 12,
  /** Candidates decoded from the tape in one pass (periodic + scene change). */
  candidates: 40,
  /** Width of the grey raster that sharpness is measured on. */
  rasterWidth: 384,
  /** Detector confidence (thousandths) for a clear face in the strict pass (a bowed or turned-away head scores lower),
   * the floor for the relaxed pass, and the smallest face side (thousandths of the frame). */
  strictFaceScore: 900, minimumFaceScore: 750, minimumFaceSide: 60, edgeMargin: 5,
  /** Face sharpness relative to the tape's median clear face: strict pass, then a relaxed pass to reach the minimum. */
  strictSharpness: 0.75, relaxedSharpness: 0.5,
  /** Variance of the Laplacian on the face below this is blurred whatever the tape's median says. */
  absoluteFaceSharpness: 6,
  /** Two chosen frames must differ by more than this difference-hash distance (near-identical stills). */
  minimumHashDistance: 3,
});

export type FaceBox = [x: number, y: number, w: number, h: number];
export interface AutoCandidate {
  timestamp_ms: number; sha256: string; width: number; height: number; size_bytes: number;
  quality: RealFrame['quality']; quality_flags: string[];
  /** Variance of the Laplacian on the whole frame and on the face (grey raster at AUTO_FRAMES.rasterWidth). */
  sharpness: { frame: number; face: number | null };
  /** Chosen face in thousandths of the frame, detector score in thousandths, faces of comparable size in view. */
  face: { box: FaceBox; score: number; faces: number } | null;
}
export interface AutoChoice extends AutoCandidate { score: number; tier: 'strict' | 'relaxed' }
export interface AutoPick { chosen: AutoChoice[]; considered: number; with_face: number; warnings: string[] }

/** Grey pixels (one byte each, row-major), as decoded by ffmpeg `format=gray`. */
export interface GreyRaster { width: number; height: number; pixels: Uint8Array }

/** Variance of the 4-neighbour Laplacian inside a region (thousandths of the raster, default the whole raster).
 * The standard focus measure: a blurred or motion-smeared face has little high-frequency energy. */
export function laplacianVariance(raster: GreyRaster, region?: FaceBox): number {
  const { width, height, pixels } = raster;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 3 || height < 3 || pixels.length !== width * height) throw new Error('AUTO_RASTER_INVALID');
  const box = region ?? [0, 0, 1000, 1000];
  const left = Math.max(1, Math.floor(box[0] / 1000 * width)); const top = Math.max(1, Math.floor(box[1] / 1000 * height));
  const right = Math.min(width - 1, Math.ceil((box[0] + box[2]) / 1000 * width)); const bottom = Math.min(height - 1, Math.ceil((box[1] + box[3]) / 1000 * height));
  let count = 0; let sum = 0; let squares = 0;
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const at = y * width + x;
    const value = 4 * pixels[at] - pixels[at - 1] - pixels[at + 1] - pixels[at - width] - pixels[at + width];
    count++; sum += value; squares += value * value;
  }
  if (count < 16) return 0;
  const mean = sum / count; return squares / count - mean * mean;
}

/** The 32x32 box-averaged sample the existing frame quality metrics (exposure, detail, difference hash) are defined on. */
export function qualityFromRaster(raster: GreyRaster): RealFrame['quality'] {
  const { width, height, pixels } = raster; const sample = new Uint8Array(32 * 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const x0 = Math.floor(x * width / 32); const x1 = Math.max(x0 + 1, Math.floor((x + 1) * width / 32));
    const y0 = Math.floor(y * height / 32); const y1 = Math.max(y0 + 1, Math.floor((y + 1) * height / 32));
    let total = 0; let n = 0;
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { total += pixels[yy * width + xx]; n++; }
    sample[y * 32 + x] = Math.round(total / n);
  }
  return frameQuality(sample);
}

export function qualityFlags(quality: RealFrame['quality']): string[] {
  const flags: string[] = [];
  if (quality.luminance < 12 || quality.luminance > 243) flags.push('EXPOSURE_LIMIT');
  if (quality.contrast < 8) flags.push('LOW_DETAIL');
  return flags;
}

/** A face the picture can be built on: confident, big enough, not cut by the frame edge. */
export function clearFace(candidate: AutoCandidate): boolean {
  const face = candidate.face; if (!face) return false;
  const [x, y, w, h] = face.box; const margin = AUTO_FRAMES.edgeMargin;
  return face.score >= AUTO_FRAMES.minimumFaceScore && w >= AUTO_FRAMES.minimumFaceSide && h >= AUTO_FRAMES.minimumFaceSide
    && x >= margin && y >= margin && x + w <= 1000 - margin && y + h <= 1000 - margin;
}

const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); const middle = sorted.length >> 1; return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2; };

/** Chooses up to `maximum` frames, aiming for at least `minimum`, spread over the tape. Faceless, badly exposed,
 * flat or (relative to this tape) blurred frames are never chosen; when fewer than the minimum qualify, fewer are
 * returned with a warning rather than lowering the bar to a frame without a clear face. */
export function pickAutoFrames(candidates: AutoCandidate[], durationMs: number, limits: { minimum?: number; maximum?: number } = {}): AutoPick {
  const minimum = limits.minimum ?? AUTO_FRAMES.minimum; const maximum = limits.maximum ?? AUTO_FRAMES.maximum;
  if (!Number.isSafeInteger(durationMs) || durationMs < 1 || !Number.isSafeInteger(minimum) || !Number.isSafeInteger(maximum) || minimum < 0 || maximum < 1 || minimum > maximum) throw new Error('AUTO_LIMITS_INVALID');
  const withFace = candidates.filter(candidate => candidate.face !== null).length;
  const usable = candidates.filter(candidate => clearFace(candidate) && !candidate.quality_flags.length && candidate.sharpness.face !== null && candidate.sharpness.face >= AUTO_FRAMES.absoluteFaceSharpness);
  const warnings: string[] = [];
  if (!usable.length) return { chosen: [], considered: candidates.length, with_face: withFace, warnings: ['NO_CLEAR_FACE'] };
  const typical = Math.max(median(usable.map(candidate => candidate.sharpness.face!)), 1e-6);
  const rated = usable.map(candidate => {
    const relative = candidate.sharpness.face! / typical; const face = candidate.face!;
    const area = face.box[2] * face.box[3] / 1e6;
    const score = 0.5 * Math.min(relative, 2) / 2 + 0.3 * face.score / 1000 + 0.2 * Math.min(1, area / 0.05) - (face.faces > 1 ? 0.15 : 0);
    return { candidate, relative, score: Math.round(score * 1e4) / 1e4 };
  }).sort((a, b) => b.score - a.score || a.candidate.timestamp_ms - b.candidate.timestamp_ms);
  const chosen: AutoChoice[] = [];
  const spacing = Math.max(400, Math.floor(durationMs / (maximum * 2.5)));
  function fill(threshold: number, faceScore: number, gap: number, tier: AutoChoice['tier']) {
    for (const { candidate, relative, score } of rated) {
      if (chosen.length >= maximum) return;
      if (relative < threshold || candidate.face!.score < faceScore || chosen.some(other => other.sha256 === candidate.sha256)) continue;
      if (chosen.some(other => Math.abs(other.timestamp_ms - candidate.timestamp_ms) < gap || hashDistance(other.quality.difference_hash, candidate.quality.difference_hash) <= AUTO_FRAMES.minimumHashDistance)) continue;
      chosen.push({ ...candidate, score, tier });
    }
  }
  fill(AUTO_FRAMES.strictSharpness, AUTO_FRAMES.strictFaceScore, spacing, 'strict');
  if (chosen.length < minimum) fill(AUTO_FRAMES.relaxedSharpness, AUTO_FRAMES.minimumFaceScore, Math.floor(spacing / 2), 'relaxed');
  if (chosen.length < minimum) warnings.push('FEWER_AUTO_FRAMES');
  chosen.sort((a, b) => a.timestamp_ms - b.timestamp_ms);
  return { chosen, considered: candidates.length, with_face: withFace, warnings };
}

/** ffmpeg `select` expression for the candidate pass: the first frame, then one at least every `spacing` seconds, plus
 * any frame where the picture changes (scene score above 0.3) once `gap` seconds have passed since the last one. */
export function candidateSelect(durationMs: number): string {
  const seconds = durationMs / 1000; const spacing = Math.max(0.25, seconds / (AUTO_FRAMES.candidates - 8)); const gap = Math.max(0.4, spacing / 2);
  const value = (n: number) => n.toFixed(3);
  // gt(sum,0): exactly 1 when any rule holds, so the single output is always addressed.
  return `gt(isnan(prev_selected_t)+gte(t-prev_selected_t\\,${value(spacing)})+gt(scene\\,0.3)*gte(t-prev_selected_t\\,${value(gap)})\\,0)`;
}
