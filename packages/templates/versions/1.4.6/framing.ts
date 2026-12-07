/** 1.4.3 portrait framing: every person's face the same size and at the same height in every portrait slot.
 *
 * A crop is expressed like CSS object-fit: cover plus a zoom. `zoom` 1 is the largest crop of the slot's aspect that
 * fits the image (exactly the 1.4.1 cover crop); zoom z shows 1/z of that height. `focal` [fx, fy] in 0..1 places the
 * crop the way object-position percentages do: left = (W - cropW) * fx, top = (H - cropH) * fy. So a crop never
 * leaves the picture: nothing is padded, stretched or invented, whatever the input.
 *
 * Automatic framing (no person-specific crop chosen) aims for the house standard measured from the owner's reference
 * sheets: the detected face box is FACE_HEIGHT of the slot height, the eye line sits EYE_LINE from the top, the eyes
 * are centred left to right. When the picture cannot meet it (the person fills the frame, the face is tiny in a low
 * resolution frame, or the face is at the picture's edge) the crop gets as close as the real pixels allow and the
 * result names the limit, so checks can say so honestly. */

export const FRAMING = Object.freeze({
  /** Detected face box height ÷ slot height (reference sheets: 0.30–0.39, mean 0.345). */
  faceHeight: 0.34,
  /** Eye line ÷ slot height, from the top (reference sheets: 0.24–0.37). */
  eyeLine: 0.32,
  /** Largest enlargement of source pixels onto 1920x1080 canvas pixels before the crop stops zooming in. Real
   * introductions are often 800x480 full-length shots (face ~60 px): meeting the standard there needs ~2.8x. */
  maxUpscale: 3,
  /** Manual zoom range. */
  minZoom: 1, maxZoom: 4,
  /** Size limits are reported only beyond this share (face 0.29–0.39 of the slot stays within the reference range). */
  sizeTolerance: 0.15,
  /** Position limits are reported only when the eye line or centre moves more than this share of the crop height
   * (eye line 0.24–0.40, the reference range). */
  edgeTolerance: 0.08,
});

export type FramingLimit = 'close' | 'low_resolution' | 'edge';
/** Subject geometry as stored (thousandths of the image width for x, height for y). */
export interface Subject { face: readonly [number, number, number, number]; eyes: readonly [readonly [number, number], readonly [number, number]] | null }
export interface Framing { focal: [number, number]; zoom: number; limits: FramingLimit[] }
export interface CropRect { x: number; y: number; w: number; h: number }

const finite = (value: number) => Number.isFinite(value) ? value : 0;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const round4 = (value: number) => Math.round(value * 10000) / 10000;

/** Size of the zoom-1 crop of `aspect` (width ÷ height) inside a W×H picture. */
export function coverSize(natural: readonly [number, number], aspect: number): { w: number; h: number } {
  const [W, H] = natural; const h = Math.min(H, W / aspect); return { w: h * aspect, h };
}

/** Source-pixel crop for a cover box with a focal point and zoom (the single rendering rule for HTML, PDF and PowerPoint). */
export function cropRect(natural: readonly [number, number], aspect: number, focal: readonly [number, number] = [0.5, 0.5], zoom = 1): CropRect {
  const [W, H] = natural; if (!(W > 0) || !(H > 0) || !(aspect > 0)) throw new Error('FRAMING_INPUT_INVALID');
  const cover = coverSize(natural, aspect); const z = clamp(finite(zoom) || 1, FRAMING.minZoom, FRAMING.maxZoom);
  const w = cover.w / z; const h = cover.h / z;
  return { x: (W - w) * clamp(finite(focal[0]), 0, 1), y: (H - h) * clamp(finite(focal[1]), 0, 1), w, h };
}

/** Automatic house framing for one slot. `slotHeight` is the slot height in 1920x1080 canvas pixels. */
export function autoFraming(natural: readonly [number, number], aspect: number, slotHeight: number, subject: Subject): Framing {
  const [W, H] = natural; if (!(W > 0) || !(H > 0) || !(aspect > 0) || !(slotHeight > 0)) throw new Error('FRAMING_INPUT_INVALID');
  const limits: FramingLimit[] = [];
  const faceHeight = subject.face[3] / 1000 * H;
  const eyeX = subject.eyes ? (subject.eyes[0][0] + subject.eyes[1][0]) / 2000 * W : (subject.face[0] + subject.face[2] / 2) / 1000 * W;
  // Without eye points, the eyes sit about 40% down a YuNet face box.
  const eyeY = subject.eyes ? (subject.eyes[0][1] + subject.eyes[1][1]) / 2000 * H : (subject.face[1] + subject.face[3] * 0.4) / 1000 * H;
  const cover = coverSize(natural, aspect);
  let height = faceHeight / FRAMING.faceHeight;
  if (height > cover.h * (1 + FRAMING.sizeTolerance)) limits.push('close');
  const minimum = Math.min(cover.h, slotHeight / FRAMING.maxUpscale);
  if (height < minimum * (1 - FRAMING.sizeTolerance)) limits.push('low_resolution');
  height = clamp(height, minimum, cover.h);
  const width = height * aspect;
  const wantLeft = eyeX - width / 2; const wantTop = eyeY - FRAMING.eyeLine * height;
  const left = clamp(wantLeft, 0, W - width); const top = clamp(wantTop, 0, H - height);
  if (Math.abs(left - wantLeft) > FRAMING.edgeTolerance * height || Math.abs(top - wantTop) > FRAMING.edgeTolerance * height) limits.push('edge');
  const spareX = W - width; const spareY = H - height;
  return { focal: [round4(spareX > 1e-6 ? left / spareX : 0.5), round4(spareY > 1e-6 ? top / spareY : 0.5)], zoom: round4(cover.h / height), limits };
}
