/** Named portrait framings (cycle 14): turn a detected face into an ordinary person-specific crop (focal + zoom).
 *
 * The maths is the template's own automatic framing (templates 1.4.5 framing.ts `autoFraming`), copied here because
 * pinned template files are never edited and the domain does not depend on a template version. A parity test checks
 * that `head_and_shoulders` gives exactly what the template's automatic framing gives.
 *
 * The result is a `portrait_crop` like any chosen crop, so every renderer (slide editor, HTML/PDF, PowerPoint) already
 * draws it with one rule: zoom 1 = the largest crop of the slot's shape that fits the picture; zoom z shows 1/z of that
 * height; focal places the crop like CSS object-position (left = (W - cropW) × focal_x). */

import type { PortraitCrop } from './candidate-types.ts';
import type { PortraitEyes, PortraitFace } from './portrait-framing.ts';

export interface FramingPreset {
  /** Detected face box height ÷ slot height. Smaller shows more of the body. */
  face_height: number;
  /** Eye line ÷ slot height, measured from the top. */
  eye_line: number;
  /** Largest enlargement of source pixels onto 1920×1080 canvas pixels before the crop stops zooming in. */
  max_upscale: number;
}
export type FramingPresetName = 'head_to_chest' | 'head_and_shoulders';
export const FRAMING_PRESETS: Readonly<Record<FramingPresetName, Readonly<FramingPreset>>> = Object.freeze({
  /** Head to chest: the face is about a quarter of the frame, the eyes near the top third. */
  head_to_chest: Object.freeze({ face_height: 0.26, eye_line: 0.30, max_upscale: 3 }),
  /** The template's automatic house framing (1.4.3–1.4.5 FRAMING). */
  head_and_shoulders: Object.freeze({ face_height: 0.34, eye_line: 0.32, max_upscale: 3 }),
});
export const FRAMING_PRESET_NAMES = Object.keys(FRAMING_PRESETS) as FramingPresetName[];
export const isFramingPreset = (value: unknown): value is FramingPresetName => typeof value === 'string' && Object.hasOwn(FRAMING_PRESETS, value);

/** Every portrait slot of templates 1.4.3–1.4.5 has this shape (464×499 canvas pixels; smaller grid cells keep it). */
export const PORTRAIT_SLOT_ASPECT = 464 / 499;
/** Height of the one-row portrait slot in canvas pixels (the low-resolution limit is measured against it). */
export const PORTRAIT_SLOT_HEIGHT = 499;
export const CROP_ZOOM_MIN = 1;
export const CROP_ZOOM_MAX = 4;
/** Shares beyond which a limit is named (the template's sizeTolerance / edgeTolerance). */
const SIZE_TOLERANCE = 0.15;
const EDGE_TOLERANCE = 0.08;

/** Why a picture could not reach the preset exactly: the person fills the frame (close), the face is tiny in a small
 * picture (low_resolution), or the face is at the picture's edge (edge). The crop still gets as close as it can. */
export type FramingPresetLimit = 'close' | 'low_resolution' | 'edge';
export interface PresetFraming { crop: Required<PortraitCrop>; limits: FramingPresetLimit[] }

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;
function invalidInput(): never { throw new Error('FRAMING_INPUT_INVALID'); }

/** The crop for `preset` from a detected face (thousandths of the picture), with the limits it ran into. */
export function framingFromSubject(preset: FramingPreset, face: PortraitFace | readonly [number, number, number, number], eyes: PortraitEyes | readonly [readonly [number, number], readonly [number, number]] | null,
  imgW: number, imgH: number, slotAspect: number = PORTRAIT_SLOT_ASPECT, slotHeight: number = PORTRAIT_SLOT_HEIGHT): PresetFraming {
  const W = imgW; const H = imgH;
  if (!(W > 0) || !(H > 0) || !(slotAspect > 0) || !(slotHeight > 0) || !Array.isArray(face) || face.length !== 4 || !face.every(Number.isFinite)) invalidInput();
  if (!(preset.face_height > 0) || !(preset.max_upscale > 0) || !Number.isFinite(preset.eye_line)) invalidInput();
  const limits: FramingPresetLimit[] = [];
  const faceHeight = face[3] / 1000 * H;
  const eyeX = eyes ? (eyes[0][0] + eyes[1][0]) / 2000 * W : (face[0] + face[2] / 2) / 1000 * W;
  // Without eye points, the eyes sit about 40% down a YuNet face box.
  const eyeY = eyes ? (eyes[0][1] + eyes[1][1]) / 2000 * H : (face[1] + face[3] * 0.4) / 1000 * H;
  const coverH = Math.min(H, W / slotAspect);
  let height = faceHeight / preset.face_height;
  if (height > coverH * (1 + SIZE_TOLERANCE)) limits.push('close');
  const minimum = Math.min(coverH, slotHeight / preset.max_upscale);
  if (height < minimum * (1 - SIZE_TOLERANCE)) limits.push('low_resolution');
  // Never closer than 4× (the stored crop's range), never wider than the whole picture.
  height = clamp(height, Math.max(minimum, coverH / CROP_ZOOM_MAX), coverH);
  const width = height * slotAspect;
  const wantLeft = eyeX - width / 2; const wantTop = eyeY - preset.eye_line * height;
  const left = clamp(wantLeft, 0, W - width); const top = clamp(wantTop, 0, H - height);
  if (Math.abs(left - wantLeft) > EDGE_TOLERANCE * height || Math.abs(top - wantTop) > EDGE_TOLERANCE * height) limits.push('edge');
  const spareX = W - width; const spareY = H - height;
  return { crop: { focal_x: round(clamp(spareX > 1e-6 ? left / spareX : 0.5, 0, 1), 4), focal_y: round(clamp(spareY > 1e-6 ? top / spareY : 0.5, 0, 1), 4),
    zoom: round(clamp(coverH / height, CROP_ZOOM_MIN, CROP_ZOOM_MAX), 4) }, limits };
}

/** A stored `portrait_crop` ({focal_x, focal_y, zoom}, all within the ranges `eps.cast_crop_valid` accepts) for a preset. */
export function cropFromSubject(preset: FramingPreset, face: PortraitFace | readonly [number, number, number, number], eyes: PortraitEyes | readonly [readonly [number, number], readonly [number, number]] | null,
  imgW: number, imgH: number, slotAspect: number = PORTRAIT_SLOT_ASPECT, slotHeight: number = PORTRAIT_SLOT_HEIGHT): Required<PortraitCrop> {
  return framingFromSubject(preset, face, eyes, imgW, imgH, slotAspect, slotHeight).crop;
}

/** The source-pixel rectangle a crop shows in a slot of `aspect` (width ÷ height): the single rendering rule the
 * templates use (framing.ts `cropRect`), here for tools that draw outside the templates (contact sheets). */
export function cropRectOf(natural: readonly [number, number], aspect: number, crop: Pick<PortraitCrop, 'focal_x' | 'focal_y' | 'zoom'> | null): { x: number; y: number; w: number; h: number } {
  const [W, H] = natural; if (!(W > 0) || !(H > 0) || !(aspect > 0)) invalidInput();
  const fx = crop ? crop.focal_x : 0.5; const fy = crop ? crop.focal_y : 0.4;
  const h0 = Math.min(H, W / aspect); const w0 = h0 * aspect;
  const z = clamp(Number.isFinite(crop?.zoom) ? crop!.zoom! : 1, CROP_ZOOM_MIN, CROP_ZOOM_MAX);
  const w = w0 / z; const h = h0 / z;
  const safe = (value: number) => clamp(Number.isFinite(value) ? value : 0, 0, 1);
  return { x: (W - w) * safe(fx), y: (H - h) * safe(fy), w, h };
}
