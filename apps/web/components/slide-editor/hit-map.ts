import type { ReviewSlide } from '../../../../packages/domain/src/review-types';
import { GRID_PAGE_CAPACITY as SLOT_GRID_CAPACITY, slotGrid as slotGrid144 } from '../../../../packages/templates/versions/1.4.4/layouts';
import { GRID_PAGE_CAPACITY as FIXED_GRID_CAPACITY, slotGrid as slotGrid146 } from '../../../../packages/templates/versions/1.4.6/layouts';
import { GRID_PAGE_CAPACITY as FINAL_LABELS_CAPACITY, slotGrid as slotGrid147 } from '../../../../packages/templates/versions/1.4.7/layouts';

/** A box in stage pixels, relative to the top-left of the drawn slide. */
export interface Rect { x: number; y: number; w: number; h: number }
/** One measured element of the drawn page. `source` is the template's 1-based index into review.slides. */
export interface RawHit { kind: 'text' | 'media' | 'label'; field: string | null; source: number | null; rect: Rect; text?: string }
/** Everything the editor can point at for one person on the page. */
export interface PersonTarget { source: number; slide: ReviewSlide; card: Rect; photo: Rect | null; name: Rect | null; details: Rect | null; label: Rect | null;
  /** The template drew the silhouette for this person: they have no picture. */
  placeholder?: boolean }
export interface FieldTarget { field: string; source: number | null; rect: Rect; text: string }
/** `pending` is the empty-slot silhouette of a Pending page (a picture with no owner). `agencyLogo`/`clientLogo` are the
 * drawn cover logos, told apart by the template's alt text ("Agency logo" lower left, "Client logo" lower right). */
export interface SlideTargets { people: PersonTarget[]; fields: FieldTarget[]; logos: Rect[]; agencyLogo: Rect | null; clientLogo: Rect | null; pending: Rect | null }

const CAPTION_FIELDS = new Set(['presentation.caption_name', 'presentation.caption_details']);
const number = (value: string | null) => value !== null && /^\d+$/u.test(value) ? Number(value) : null;

/** Reads the drawn page (inside the stage's shadow root) into stage-pixel boxes. Only template markers are used:
 * `data-fit-field`/`data-fit-source` on text, `.ef-media` (with its `ef-role-*` class and owner) on pictures and the
 * position-label text style. Nothing in the template is changed for the editor. */
export function collectHits(root: ShadowRoot, frame: Element): RawHit[] {
  const base = frame.getBoundingClientRect();
  const rect = (element: Element): Rect => { const box = element.getBoundingClientRect(); return { x: box.left - base.left, y: box.top - base.top, w: box.width, h: box.height }; };
  const hits: RawHit[] = [];
  root.querySelectorAll('[data-fit-field]').forEach(element => hits.push({ kind: 'text', field: element.getAttribute('data-fit-field'), source: number(element.getAttribute('data-fit-source')), rect: rect(element), text: element.textContent ?? '' }));
  root.querySelectorAll('.ef-media').forEach(element => {
    const role = [...element.classList].find(name => name.startsWith('ef-role-'))?.slice('ef-role-'.length) ?? null;
    const box = rect(element);
    // A cover logo is named by its alt text. While its picture is still loading the template draws an empty box with no
    // <img>; the side of the page then tells which it is (agency lower left, client lower right on every cover).
    const alt = role === 'logo' ? element.querySelector('img')?.getAttribute('alt') || (box.x + box.w / 2 < base.width / 2 ? 'Agency logo' : 'Client logo') : undefined;
    hits.push({ kind: 'media', field: role, source: number(element.getAttribute('data-fit-source')), rect: box, ...(alt ? { text: alt } : {}) });
  });
  root.querySelectorAll('[class*="ef-s-castStatus"]').forEach(element => hits.push({ kind: 'label', field: null, source: null, rect: rect(element), text: element.textContent ?? '' }));
  return hits;
}

const union = (boxes: (Rect | null)[]): Rect => {
  const kept = boxes.filter((box): box is Rect => box !== null);
  const left = Math.min(...kept.map(box => box.x)); const top = Math.min(...kept.map(box => box.y));
  const right = Math.max(...kept.map(box => box.x + box.w)); const bottom = Math.max(...kept.map(box => box.y + box.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
};
const centreX = (box: Rect) => box.x + box.w / 2;

/** Groups the measured page by person: each owned picture with its caption lines and the position label drawn
 * directly above it. Other measured text (subtitle, note, cover fields, scene title) is listed as fields. */
export function buildTargets(hits: RawHit[], slides: readonly ReviewSlide[]): SlideTargets {
  const people: PersonTarget[] = [];
  const labels = hits.filter(hit => hit.kind === 'label');
  for (const media of hits.filter(hit => hit.kind === 'media' && hit.source !== null && (hit.field === 'frame' || hit.field === 'placeholder'))) {
    const source = media.source!; const slide = slides[source - 1]; if (!slide || people.some(person => person.source === source)) continue;
    const photo = media.rect;
    const name = hits.find(hit => hit.kind === 'text' && hit.source === source && hit.field === 'presentation.caption_name')?.rect ?? null;
    const details = hits.find(hit => hit.kind === 'text' && hit.source === source && hit.field === 'presentation.caption_details')?.rect ?? null;
    // The label of this card: drawn above the picture, centred over it, within 40% of the picture height.
    const label = labels.filter(hit => Math.abs(centreX(hit.rect) - centreX(photo)) <= photo.w / 2 && hit.rect.y + hit.rect.h <= photo.y + 2 && photo.y - (hit.rect.y + hit.rect.h) <= photo.h * 0.4)
      .sort((a, b) => b.rect.y - a.rect.y)[0]?.rect ?? null;
    people.push({ source, slide, photo, name, details, label, card: union([label, photo, name, details]), placeholder: media.field === 'placeholder' });
  }
  people.sort((a, b) => a.card.y - b.card.y || a.card.x - b.card.x);
  const fields = hits.filter(hit => hit.kind === 'text' && hit.field && !CAPTION_FIELDS.has(hit.field)).map(hit => ({ field: hit.field!, source: hit.source, rect: hit.rect, text: hit.text ?? '' }));
  const logoHits = hits.filter(hit => hit.kind === 'media' && hit.field === 'logo');
  const logos = logoHits.map(hit => hit.rect);
  const agencyLogo = logoHits.find(hit => hit.text === 'Agency logo')?.rect ?? null;
  const clientLogo = logoHits.find(hit => hit.text === 'Client logo')?.rect ?? null;
  const pending = hits.find(hit => hit.kind === 'media' && hit.field === 'placeholder' && hit.source === null)?.rect ?? null;
  return { people, fields, logos, agencyLogo, clientLogo, pending };
}

/** The edit-only "Add person" control of a slot page with people on it (owner sketch, 2026-12-03).
 * - `circle`: centre of the small "+" — on the right edge of the last picture, or, when the next person starts a new
 *   row, in the strip under the cast zone below where that row will be. Always inside the slide.
 * - `ghost`: the exact picture box the next person takes in the template's own grid for count + 1, so the preview card
 *   always has the same size and shape as everyone else's.
 * - `moves[i]`: where person i's picture goes in that grid (the preview slides the drawn cards there).
 * `ghost` is null when the page is full (the next person starts another page) or the page is not a slot grid. */
export interface AddPlan { circle: { x: number; y: number }; ghost: Rect | null; moves: Rect[]; newRow: boolean; full: boolean }
const PAGE_WIDTH = 1920; const PAGE_HEIGHT = 1080; const ZONE_BOTTOM = 1022;
/** The slot grid a template draws with: 1.4.4 and 1.4.5 share one, 1.4.6 has the fixed-gap grid (twelve a page); 1.4.7
 * draws that grid without the position-label row (larger portraits) in every lane but Final (`1.4.7-final`, labelled). */
export type GridGeometry = '1.4.4' | '1.4.6' | '1.4.7' | '1.4.7-final';
const GRIDS = { '1.4.4': { capacity: SLOT_GRID_CAPACITY, cells: slotGrid144 }, '1.4.6': { capacity: FIXED_GRID_CAPACITY, cells: slotGrid146 },
  '1.4.7': { capacity: FINAL_LABELS_CAPACITY, cells: (count: number) => slotGrid147(count, { labels: false }) },
  '1.4.7-final': { capacity: FINAL_LABELS_CAPACITY, cells: (count: number) => slotGrid147(count, { labels: true }) } } as const;
/** The grid geometry of a template version (and, from 1.4.7, the page's lane: the stored `output_type`), or false when
 * its pages are not a slot grid. */
export const gridGeometryOf = (template: string, lane?: string | null): GridGeometry | false => template === '1.4.7' ? (lane === 'final' ? '1.4.7-final' : '1.4.7')
  : template === '1.4.6' ? '1.4.6' : template === '1.4.4' || template === '1.4.5' ? '1.4.4' : false;
export function nextCellPlan(people: readonly PersonTarget[], stage: { width: number; height: number }, grid: GridGeometry | boolean = '1.4.4', size = 32): AddPlan | null {
  const last = people.at(-1); if (!last) return null;
  const k = stage.width / PAGE_WIDTH; const scaled = ([x, y, w, h]: readonly number[]): Rect => ({ x: x * k, y: y * k, w: w * k, h: h * k });
  const r = size / 2 + 2; const within = (x: number, y: number) => ({ x: Math.min(Math.max(x, r), stage.width - r), y: Math.min(Math.max(y, r), stage.height - r) });
  const photo = last.photo ?? last.card; const edge = within(photo.x + photo.w, photo.y + photo.h / 2);
  const count = people.length; const geometry = GRIDS[grid === true ? '1.4.4' : grid === false ? '1.4.4' : grid];
  if (!grid || count >= geometry.capacity) return { circle: edge, ghost: null, moves: [], newRow: false, full: count >= geometry.capacity };
  const now = geometry.cells(count); const next = geometry.cells(count + 1);
  const ghost = scaled(next.cells[count].portrait); const moves = people.map((_, n) => scaled(next.cells[n].portrait));
  const newRow = next.rows > now.rows;
  const circle = newRow ? within(ghost.x + ghost.w / 2, ((ZONE_BOTTOM + PAGE_HEIGHT) / 2) * k) : edge;
  return { circle, ghost, moves, newRow, full: false };
}
