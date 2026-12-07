import { autoFraming, coverSize, cropRect, FRAMING, type FramingLimit, type Subject } from '../../../../packages/templates/versions/1.4.4/framing';
import type { CandidateFrame, PortraitCrop } from '../../../../packages/domain/src/candidate-types';
import type { Rect } from './hit-map';

/** Framing a portrait on the slide itself (owner 2026-12-03). Every number here follows the template's own crop rule
 * (1.4.4 framing.ts, identical to 1.4.3), so the picture moved and zoomed in the slide's frame is exactly what the deck,
 * the PDF and PowerPoint print. A crop never leaves the picture: zooming out stops at the whole picture (1×). */

const PAGE_WIDTH = 1920;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/** The portrait slot in 1920×1080 canvas pixels, measured from the drawn photo box (grid cells differ per page). */
export function slotOfPhoto(photo: Rect, stageWidth: number): { width: number; height: number } {
  const k = stageWidth > 0 ? stageWidth / PAGE_WIDTH : 1; return { width: photo.w / k, height: photo.h / k };
}

export type FrameMode = 'manual' | 'auto' | 'default';
export interface ResolvedFrame { focal: readonly [number, number]; zoom: number; limits: FramingLimit[]; mode: FrameMode }
/** The crop the deck uses for this slot: the chosen crop, else house framing from the detected face, else the default focus
 * (layouts.portraitCrop with the template's default focal point). */
export function resolveFrame(natural: readonly [number, number], crop: PortraitCrop | null, subject: Subject | null, slot: { width: number; height: number }): ResolvedFrame {
  if (crop) return { focal: [crop.focal_x, crop.focal_y], zoom: clamp(crop.zoom ?? 1, FRAMING.minZoom, FRAMING.maxZoom), limits: [], mode: 'manual' };
  if (subject) return { ...autoFraming(natural, slot.width / slot.height, slot.height, subject), mode: 'auto' };
  return { focal: [0.5, 0.4], zoom: 1, limits: [], mode: 'default' };
}

/** A crop as the API stores it (focal to three decimals, zoom to two, both clamped). */
export function toCrop(focal: readonly [number, number], zoom: number): PortraitCrop {
  return { focal_x: round(clamp(focal[0], 0, 1), 3), focal_y: round(clamp(focal[1], 0, 1), 3), zoom: round(clamp(zoom, FRAMING.minZoom, FRAMING.maxZoom), 2) };
}

/** The picture's position inside the frame, as CSS percentages of the frame (the template's exact-rectangle drawing). */
export function imageStyle(natural: readonly [number, number], aspect: number, focal: readonly [number, number], zoom: number) {
  const crop = cropRect(natural, aspect, focal, zoom); const pct = (value: number) => `${round(value * 100, 4)}%`;
  return { left: pct(-crop.x / crop.w), top: pct(-crop.y / crop.h), width: pct(natural[0] / crop.w), height: pct(natural[1] / crop.h) };
}

/** The same position as `imageStyle`, drawn with a transform only (package C, item 12). The picture keeps one size per
 * frame (the whole picture covering it, as at 1×) and only `translate()` and `scale()` change while it is moved or
 * zoomed, so an edit never makes the browser lay out the slide again and can be animated on the compositor. */
export function imageTransform(natural: readonly [number, number], aspect: number, focal: readonly [number, number], zoom: number) {
  const cover = coverSize(natural, aspect); const crop = cropRect(natural, aspect, focal, zoom);
  const baseW = natural[0] / cover.w; const baseH = natural[1] / cover.h; const z = cover.w / crop.w;
  const pct = (value: number) => `${round(value * 100, 4)}%`;
  return { width: pct(baseW), height: pct(baseH), transform: `translate(${pct(-crop.x / crop.w / baseW)}, ${pct(-crop.y / crop.h / baseH)}) scale(${round(z, 5)})` };
}

/** One zoom step of the − and + buttons: 5% of the current zoom, snapping onto the limits (package C, item 24). */
export const ZOOM_STEP = 1.05;
export function stepZoom(zoom: number, direction: 1 | -1): number {
  const next = clamp(direction > 0 ? zoom * ZOOM_STEP : zoom / ZOOM_STEP, FRAMING.minZoom, FRAMING.maxZoom);
  return Math.abs(next - FRAMING.minZoom) < 0.005 ? FRAMING.minZoom : Math.abs(next - FRAMING.maxZoom) < 0.005 ? FRAMING.maxZoom : next;
}

/** Dragging the picture by (dx, dy) frame pixels: the picture follows the pointer and stops at its edges. */
export function dragFocal(natural: readonly [number, number], aspect: number, start: readonly [number, number], zoom: number, dx: number, dy: number, frame: { w: number; h: number }): [number, number] {
  const rect = cropRect(natural, aspect, start, zoom); const spareX = natural[0] - rect.w; const spareY = natural[1] - rect.h;
  const sx = dx / frame.w * rect.w; const sy = dy / frame.h * rect.h;
  return [spareX > 1e-6 ? clamp(start[0] - sx / spareX, 0, 1) : 0.5, spareY > 1e-6 ? clamp(start[1] - sy / spareY, 0, 1) : 0.5];
}

/** Zooming to `next` around a point of the frame (`anchor` 0..1 of its width and height; the centre for buttons and
 * keys): the part of the picture under that point stays there, as far as the picture's edges allow. */
export function zoomAround(natural: readonly [number, number], aspect: number, focal: readonly [number, number], zoom: number, next: number, anchor: readonly [number, number] = [0.5, 0.5]): { focal: [number, number]; zoom: number } {
  const z = clamp(next, FRAMING.minZoom, FRAMING.maxZoom); const before = cropRect(natural, aspect, focal, zoom);
  const px = before.x + anchor[0] * before.w; const py = before.y + anchor[1] * before.h;
  const cover = coverSize(natural, aspect); const w = cover.w / z; const h = cover.h / z;
  const spareX = natural[0] - w; const spareY = natural[1] - h;
  const x = clamp(px - anchor[0] * w, 0, Math.max(0, spareX)); const y = clamp(py - anchor[1] * h, 0, Math.max(0, spareY));
  return { focal: [spareX > 1e-6 ? x / spareX : 0.5, spareY > 1e-6 ? y / spareY : 0.5], zoom: z };
}

/** "00:12.4": a video time for people (minutes, seconds and tenths). */
export function clock(ms: number): string {
  const tenths = Math.max(0, Math.round(ms / 100)); const minutes = Math.floor(tenths / 600); const seconds = (tenths % 600) / 10;
  return `${String(minutes).padStart(2, '0')}:${seconds.toFixed(1).padStart(4, '0')}`;
}

/** Seconds typed by a person ("12.4", "1:05.25") as whole milliseconds, or null when it is not a time. */
export function parseSecond(value: string): number | null {
  const match = /^\s*(?:(\d{1,2}):)?(\d{1,4})(?:\.(\d{1,3}))?\s*$/u.exec(value); if (!match) return null;
  const minutes = match[1] ? Number(match[1]) : 0; const seconds = Number(match[2]); if (match[1] && seconds >= 60) return null;
  const ms = Math.round((minutes * 60 + seconds + Number(`0.${match[3] ?? '0'}`)) * 1000);
  return ms < 1_800_000 ? ms : null;
}

/** The frame of an introduction taken at `ms` (the extraction may land on the nearest video frame). */
export function frameAt(frames: readonly CandidateFrame[], sourceAssetId: string, ms: number, tolerance = 100): CandidateFrame | null {
  let best: CandidateFrame | null = null;
  for (const frame of frames) {
    if (frame.source_asset_id !== sourceAssetId) continue; const gap = Math.abs(frame.timestamp_ms - ms);
    if (gap <= tolerance && (!best || gap < Math.abs(best.timestamp_ms - ms))) best = frame;
  }
  return best;
}
